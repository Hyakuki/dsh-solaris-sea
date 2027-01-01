/**
 * review.js — 待核对 / 显式取代 / 拒绝。
 *
 * 原则：不删原文、不改老行。
 *   · 确认待核对 → 新条转 active，旧条追一条 supersededByKey 补丁；
 *   · 拒绝待核对 → 新条标 rejected（不删，册子里看得到为什么没用）；
 *   · 显式取代 → 两条都留，只是给旧条挂上「被谁取代」。
 *
 * 0.12.0：支持全局层（scope='global'），操作会按 key 自动找到它所在的层。
 */

import {
  readManualRawScope, manualLatestRows, manualStatus, appendManualPatch, manualFile, loadManual,
} from './store.js?v=12';

function latestMap(cwd, env, scope = 'workspace') {
  const rows = manualLatestRows(readManualRawScope(cwd, scope, env));
  return new Map(rows.map((r) => [r.key, r]));
}

function resolveScope(cwd, key, env, scope) {
  if (scope === 'global' || scope === 'workspace') return scope;
  if (latestMap(cwd, env, 'workspace').has(key)) return 'workspace';
  if (latestMap(cwd, env, 'global').has(key)) return 'global';
  return 'workspace';
}

export function reviewList({ cwd, env = process.env, scope } = {}) {
  let rows = loadManual(cwd, env);
  if (scope === 'global' || scope === 'workspace') rows = rows.filter((r) => r.scope === scope);
  const by = (s) => rows.filter((r) => manualStatus(r) === s);
  return {
    active: by('active'),
    pending: by('pending'),
    superseded: by('superseded'),
    rejected: by('rejected'),
    file: manualFile(cwd, env),
  };
}

export function confirmPending({ cwd, key, env = process.env, scope } = {}) {
  if (!key) return { ok: false, error: '没给要确认的 key' };
  const targetScope = resolveScope(cwd, key, env, scope);
  const map = latestMap(cwd, env, targetScope);
  const row = map.get(key);
  if (!row) return { ok: false, error: `册子里没有「${key}」` };
  if (manualStatus(row) !== 'pending') return { ok: false, error: `「${key}」不是待核对状态（当前：${manualStatus(row)}）` };
  const now = Date.now();
  const oldKeys = Array.isArray(row.conflictWith) ? row.conflictWith : [];
  appendManualPatch(cwd, key, {
    pending: false,
    confirmedAt: now,
    conflictResolved: 'confirmed',
  }, env, targetScope);
  for (const oldKey of oldKeys) {
    if (oldKey === key) continue;
    const oldScope = resolveScope(cwd, oldKey, env);
    const oldMap = latestMap(cwd, env, oldScope);
    const oldRow = oldMap.get(oldKey);
    if (!oldRow || manualStatus(oldRow) !== 'active') continue;
    appendManualPatch(cwd, oldKey, {
      supersededByKey: key,
      supersededAt: now,
      supersededReason: '待核对确认后被取代',
    }, env, oldScope);
  }
  return { ok: true, key, superseded: oldKeys };
}

export function rejectPending({ cwd, key, reason, env = process.env, scope } = {}) {
  if (!key) return { ok: false, error: '没给要拒绝的 key' };
  const targetScope = resolveScope(cwd, key, env, scope);
  const map = latestMap(cwd, env, targetScope);
  const row = map.get(key);
  if (!row) return { ok: false, error: `册子里没有「${key}」` };
  if (manualStatus(row) !== 'pending') return { ok: false, error: `「${key}」不是待核对状态（当前：${manualStatus(row)}）` };
  appendManualPatch(cwd, key, {
    pending: false,
    rejected: true,
    rejectedAt: Date.now(),
    rejectedReason: reason || '未通过核对',
  }, env, targetScope);
  return { ok: true, key };
}

export function supersedeManual({ cwd, oldKey, newKey, reason, env = process.env, scope } = {}) {
  if (!oldKey || !newKey) return { ok: false, error: '要给 oldKey 和 newKey' };
  if (oldKey === newKey) return { ok: false, error: '自己不能取代自己' };
  const scopeHint = scope === 'global' || scope === 'workspace' ? scope : undefined;
  const oldScope = resolveScope(cwd, oldKey, env, scopeHint);
  const newScope = resolveScope(cwd, newKey, env, scopeHint);
  const oldRow = latestMap(cwd, env, oldScope).get(oldKey);
  const newRow = latestMap(cwd, env, newScope).get(newKey);
  if (!oldRow) return { ok: false, error: `册子里没有旧条「${oldKey}」` };
  if (!newRow) return { ok: false, error: `册子里没有新条「${newKey}」` };
  if (manualStatus(newRow) === 'pending') return { ok: false, error: `「${newKey}」还在待核对，先 confirm 再取代` };
  if (manualStatus(newRow) !== 'active') return { ok: false, error: `「${newKey}」不是 active（当前：${manualStatus(newRow)}）` };
  if (manualStatus(oldRow) !== 'active') return { ok: false, error: `「${oldKey}」已经不是 active（当前：${manualStatus(oldRow)}）` };
  const now = Date.now();
  appendManualPatch(cwd, oldKey, {
    supersededByKey: newKey,
    supersededAt: now,
    supersededReason: reason || '手动取代',
  }, env, oldScope);
  appendManualPatch(cwd, newKey, {
    supersedesKey: oldKey,
    supersedesTargetAt: oldRow.at,
    supersedesSetAt: now,
  }, env, newScope);
  return { ok: true, oldKey, newKey };
}

/**
 * tombstone.js — 遗忘墓碑。
 *
 * 墓碑不是「只在索引里藏一下」：
 *   · 召回（摘要、话题、原话兜底）跳过它；
 *   · 逐字取证、顺着指针读原话跳过它；
 *   · 手记查询、每轮注入跳过它；
 *   · 「忽然浮起来」和已经缓存的快照跳过它；
 *   · 索引重建时也不会把它重新写回来。
 *
 * 墓碑本身是追加式账本，不删用户的手记原文，也不碰 DSH 自己的会话日志：
 *   ~/.dsh/solaris-sea/tombstones-global.jsonl       全局墓碑（所有工作区生效）
 *   ~/.dsh/solaris-sea/<工作区>/tombstones.jsonl     本工作区墓碑
 *
 * 目标两种：
 *   manual  key
 *   episode sid（可带 from/to；不带 from/to 表示整段会话）
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

function seaRoot(env = process.env) {
  return env?.DSH_SOLARIS_SEA || path.join(os.homedir(), '.dsh', 'solaris-sea');
}

function workspaceKey(cwd) {
  return String(cwd ?? '').replace(/[:]/g, '').replace(/[\\/]/g, '-');
}

function globalTombstoneFile(env = process.env) {
  return path.join(seaRoot(env), 'tombstones-global.jsonl');
}

function workspaceTombstoneFile(cwd, env = process.env) {
  if (!cwd) return null;
  return path.join(seaRoot(env), workspaceKey(cwd), 'tombstones.jsonl');
}

function readRows(file) {
  if (!file || !fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch { /* 坏行跳过 */ }
  }
  return out;
}

function activeInFile(file, scope, ws) {
  const active = new Map();
  for (const r of readRows(file)) {
    if (!r || !r.id) continue;
    if (r.op === 'restore') { active.delete(r.id); continue; }
    active.set(r.id, { ...r, scope, ...(ws ? { ws } : {}) });
  }
  return [...active.values()];
}

function activeGlobal(env) {
  return activeInFile(globalTombstoneFile(env), 'global', null);
}

function activeWorkspace(cwd, env) {
  const file = workspaceTombstoneFile(cwd, env);
  if (!file) return [];
  return activeInFile(file, 'workspace', workspaceKey(cwd));
}

function normSid(sid) {
  return String(sid ?? '').trim().replace(/^session-/, '');
}

function episodeMatches(t, { sid, from, to, seq }) {
  if (t.target !== 'episode') return false;
  if (normSid(t.sid) !== normSid(sid)) return false;
  const hasRange = t.from != null || t.to != null;
  if (!hasRange) return true;
  const lo = t.from ?? -Infinity;
  const hi = t.to ?? Infinity;
  if (seq != null) return seq >= lo && seq <= hi;
  if (from != null && to != null) return to >= lo && from <= hi;
  return true;
}

/** 某一段索引片段是否被墓碑盖住（global 对所有工作区生效，workspace 只对本工作区）。 */
export function isEpisodeForgotten(ep, env = process.env) {
  if (!ep) return false;
  const ws = ep.ws || null;
  const candidates = [...activeGlobal(env), ...(ws ? activeInFile(path.join(seaRoot(env), ws, 'tombstones.jsonl'), 'workspace', ws) : [])];
  return candidates.some((t) => episodeMatches(t, ep));
}

/** 某一条消息（按 sid + seq）是否落在墓碑范围里。 */
export function isMessageForgotten({ sid, seq, ws }, env = process.env) {
  const candidates = [...activeGlobal(env), ...(ws ? activeInFile(path.join(seaRoot(env), ws, 'tombstones.jsonl'), 'workspace', ws) : [])];
  return candidates.some((t) => episodeMatches(t, { sid, seq }));
}

/** 手记 key 是否被墓碑盖住。本工作区墓碑只在当前工作区生效，全局墓碑处处生效。 */
export function isManualForgotten(key, cwd, env = process.env) {
  if (!key) return false;
  const candidates = [...activeGlobal(env), ...activeWorkspace(cwd, env)];
  return candidates.some((t) => t.target === 'manual' && t.key === key);
}

export function listTombstones({ cwd, env = process.env } = {}) {
  const out = activeGlobal(env);
  if (cwd) out.push(...activeWorkspace(cwd, env));
  else {
    const root = seaRoot(env);
    if (fs.existsSync(root)) {
      for (const name of fs.readdirSync(root)) {
        const dir = path.join(root, name);
        try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
        const file = path.join(dir, 'tombstones.jsonl');
        if (fs.existsSync(file)) out.push(...activeInFile(file, 'workspace', name));
      }
    }
  }
  return out.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export function forget({
  target, scope = 'workspace', key, sid, from, to, reason = '', cwd, env = process.env,
} = {}) {
  if (!['manual', 'episode'].includes(target)) return { ok: false, error: 'target 只能是 manual 或 episode' };
  if (!['workspace', 'global'].includes(scope)) return { ok: false, error: 'scope 只能是 workspace 或 global' };
  if (scope === 'workspace' && !cwd) return { ok: false, error: '本工作区墓碑需要 cwd' };

  let clean = {};
  if (target === 'manual') {
    if (!key || !String(key).trim()) return { ok: false, error: '遗忘手记条目必须给 key' };
    clean = { key: String(key).trim() };
  } else {
    if (!sid || !String(sid).trim()) return { ok: false, error: '遗忘片段必须给 sid' };
    const hasFrom = from !== undefined && from !== null && String(from).trim() !== '';
    const hasTo = to !== undefined && to !== null && String(to).trim() !== '';
    if (hasFrom !== hasTo) return { ok: false, error: 'from 和 to 要么都给，要么都不给（不给表示整段会话）' };
    clean = { sid: String(sid).trim() };
    if (hasFrom) {
      const a = Number(from);
      const b = Number(to);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) return { ok: false, error: 'from/to 必须是有效序号，且 from ≤ to' };
      clean.from = a;
      clean.to = b;
    }
  }

  const file = scope === 'global' ? globalTombstoneFile(env) : workspaceTombstoneFile(cwd, env);
  const ws = scope === 'workspace' ? workspaceKey(cwd) : null;
  const existing = activeInFile(file, scope, ws).find((t) => {
    if (t.target !== target) return false;
    if (target === 'manual') return t.key === clean.key;
    return normSid(t.sid) === normSid(clean.sid) && (t.from ?? null) === (clean.from ?? null) && (t.to ?? null) === (clean.to ?? null);
  });
  if (existing) return { ok: true, duplicate: true, row: existing };

  const row = {
    id: `t${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`,
    op: 'forget',
    target,
    scope,
    at: Date.now(),
    ...clean,
  };
  if (reason) row.reason = String(reason);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`, 'utf8');
  return { ok: true, row };
}

export function restore({ id, target, scope, key, sid, from, to, cwd, env = process.env } = {}) {
  const files = [];
  if (!scope || scope === 'global') files.push({ file: globalTombstoneFile(env), scope: 'global', ws: null });
  if (!scope || scope === 'workspace') {
    if (cwd) files.push({ file: workspaceTombstoneFile(cwd, env), scope: 'workspace', ws: workspaceKey(cwd) });
    else {
      const root = seaRoot(env);
      if (fs.existsSync(root)) {
        for (const name of fs.readdirSync(root)) {
          const dir = path.join(root, name);
          try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
          const file = path.join(dir, 'tombstones.jsonl');
          if (fs.existsSync(file)) files.push({ file, scope: 'workspace', ws: name });
        }
      }
    }
  }

  const restored = [];
  for (const f of files) {
    const rows = activeInFile(f.file, f.scope, f.ws);
    for (const t of rows) {
      if (id && t.id !== id) continue;
      if (!id) {
        if (!target || t.target !== target) continue;
        if (target === 'manual' && t.key !== key) continue;
        if (target === 'episode') {
          if (!sid || normSid(t.sid) !== normSid(sid)) continue;
          if ((from ?? null) !== (t.from ?? null) || (to ?? null) !== (t.to ?? null)) continue;
        }
      }
      fs.appendFileSync(f.file, `${JSON.stringify({ id: t.id, op: 'restore', at: Date.now() })}\n`, 'utf8');
      restored.push(t);
    }
  }
  if (!restored.length) return { ok: false, error: '没找到匹配的墓碑（可先用 action=list 看 id）' };
  return { ok: true, restored };
}

/** 墓碑账本的修订标记：用于让「忽然浮起来」的缓存快照在遗忘后失效。 */
export function revision(env = process.env) {
  const root = seaRoot(env);
  const h = crypto.createHash('sha1');
  const add = (file) => {
    try {
      const st = fs.statSync(file);
      h.update(`${file}|${st.size}|${st.mtimeMs};`);
    } catch { /* 没有文件就不参与 */ }
  };
  add(globalTombstoneFile(env));
  if (fs.existsSync(root)) {
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
      add(path.join(dir, 'tombstones.jsonl'));
    }
  }
  return h.digest('hex').slice(0, 12);
}

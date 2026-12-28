/**
 * rehearse.js — 记忆的新陈代谢（0.11.0 改）。
 *
 * 旧版是「被检索命中就加分」——可那只是我被翻出来，不代表这条记忆真的有用，
 * 翻多了反而会自我强化。新版分开记：
 *
 *   · hits        被召回/被搜到的次数（只做统计，不再直接加权）
 *   · useful      用户确认/真的用上了（加权、加固：stability 变大）
 *   · wrong       记错了 / 失效了（降权、稳定性减半）
 *   · irrelevant  不相关（轻降权）
 *   · primeShown  主动浮起来的次数（浮了没人接，下次少浮）
 *   · stability   牢固度 S（默认 1；有效想起才变大；上限 400）
 *
 * 时间衰减走幂律：A = (1 + 年龄 / (H/3))^-0.5，H = 45 × S（天）。
 * S=1 时 45 天剩一半；S 越大越耐忘。被动召回不刷新年龄，只有 useful 才刷新 lastUseful。
 *
 * 数据存 `<工作区>/growth.json`，反馈流水另记 `feedback.jsonl`。
 */

import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.js?v=11';

const MAX_KEYS = 4000;
const cache = new Map(); // file -> { mtimeMs, size, data }

function growthFile(cwd, env) {
  return path.join(store.seaDir(cwd, env), 'growth.json');
}

function keyOf(ep) {
  if (!ep || !ep.sid || ep.from == null || ep.to == null) return '';
  return `${ep.sid}#${ep.from}#${ep.to}`;
}

function load(cwd, env) {
  const file = growthFile(cwd, env);
  let mtimeMs = 0;
  let size = 0;
  try {
    const st = fs.statSync(file);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    return {};
  }
  // 以文件 mtime/size 为准而不是固定缓存时间：插件入口与 query.js 里各有一份
  // rehearse 模块实例，任何一边记了反馈，另一边下一次调用就能看见最新数据。
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.data;
  let data = {};
  try {
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) data = obj;
  } catch { /* 坏了就当空的 */ }
  cache.set(file, { mtimeMs, size, data });
  return data;
}

function save(cwd, env, data) {
  try {
    const keys = Object.keys(data);
    if (keys.length > MAX_KEYS) {
      const stamp = (e) => e?.retention === 'longer' || e?.retention === 'longest' ? Infinity
        : Math.max(Number(e?.lastUseful) || 0, Number(e?.lastHit) || 0, Number(e?.lastReplay) || 0);
      keys.sort((a, b) => stamp(data[a]) - stamp(data[b]));
      for (const k of keys.slice(0, keys.length - MAX_KEYS)) delete data[k];
    }
    const file = growthFile(cwd, env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    store.writeFileAtomic(file, JSON.stringify(data));
    const st = fs.statSync(file);
    cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, data });
    return true;
  } catch {
    return false;
  }
}

function waitEntry(data, key, create = false) {
  let e = data[key];
  if ((!e || typeof e !== 'object') && create) {
    e = {};
    data[key] = e;
  }
  return e && typeof e === 'object' ? e : null;
}

/** 这几段刚被搜到：只记 hits 和 lastHit，不再直接抬权重。返回记下的条数。 */
export function bump(cwd, eps, env = process.env) {
  if (!cwd || !Array.isArray(eps) || !eps.length) return 0;
  try {
    const data = load(cwd, env);
    const now = Date.now();
    let n = 0;
    for (const ep of eps) {
      const k = keyOf(ep);
      if (!k) continue;
      const e = waitEntry(data, k, true);
      e.hits = (Number(e.hits) || 0) + 1;
      e.lastHit = now;
      n += 1;
    }
    if (!n) return 0;
    save(cwd, env, data);
    return n;
  } catch {
    return 0;
  }
}

/** 兼容旧名。 */
export const recordHit = bump;

/**
 * 反馈：useful 有效 / wrong 记错·失效 / irrelevant 不相关。
 * 不改原文，只改生长数据；返回更新后的条目。
 */
export function feedback(cwd, ep, signal, note = '', env = process.env) {
  if (!cwd || !ep) return null;
  const sig = String(signal || '').toLowerCase();
  if (!['useful', 'wrong', 'irrelevant'].includes(sig)) return null;
  const k = keyOf(ep);
  if (!k) return null;
  try {
    const data = load(cwd, env);
    const now = Date.now();
    const e = waitEntry(data, k, true);
    const s = Number.isFinite(e.stability) ? e.stability : 1;
    if (sig === 'useful') {
      e.useful = (Number(e.useful) || 0) + 1;
      e.lastUseful = now;
      e.stability = Math.min(400, Math.max(1, s) * 1.6 + 2);
    } else if (sig === 'wrong') {
      e.wrong = (Number(e.wrong) || 0) + 1;
      e.lastWrong = now;
      e.stability = Math.max(1, s * 0.5);
    } else {
      e.irrelevant = (Number(e.irrelevant) || 0) + 1;
      e.lastIrrelevant = now;
      e.stability = Math.max(1, s * 0.85);
    }
    e.updatedAt = now;
    save(cwd, env, data);
    try {
      const log = path.join(store.seaDir(cwd, env), 'feedback.jsonl');
      store.appendJsonl(log, {
        at: now, key: k, sig, note: String(note ?? '').slice(0, 300),
      });
    } catch { /* 流水记不上不影响生长数据 */ }
    return { key: k, ...e };
  } catch {
    return null;
  }
}

/** 反馈带来的权重系数：有效加分、错误降权、不相关轻降。只在有反馈时偏离 1。 */
export function boostOf(cwd, ep, env = process.env) {
  if (!cwd || !ep) return 1;
  try {
    const k = keyOf(ep);
    if (!k) return 1;
    const e = load(cwd, env)[k];
    if (!e) return 1;
    const u = Number(e.useful) || 0;
    const w = Number(e.wrong) || 0;
    const ir = Number(e.irrelevant) || 0;
    if (!u && !w && !ir) return 1;
    const raw = 1 + 0.35 * Math.log1p(Math.min(u, 10)) - 0.5 * Math.min(w, 3) - 0.12 * Math.min(ir, 5);
    return Math.max(0.4, Math.min(1.8, raw));
  } catch {
    return 1;
  }
}

export function stabilityOf(cwd, ep, env = process.env) {
  if (!cwd || !ep) return 1;
  try {
    const k = keyOf(ep);
    const e = k ? load(cwd, env)[k] : null;
    const s = Number(e?.stability);
    return Number.isFinite(s) && s >= 1 ? Math.min(400, s) : 1;
  } catch {
    return 1;
  }
}

/** 年龄从哪天算：只有被确认有用（或晚上加固）才刷新；纯搜到不重置年龄。 */
export function refreshTsOf(cwd, ep, env = process.env) {
  if (!ep) return 0;
  try {
    const k = cwd ? keyOf(ep) : '';
    const e = k ? load(cwd, env)[k] : null;
    if (e?.lastUseful) return e.lastUseful;
  } catch { /* 忽略 */ }
  return ep.endTs ?? ep.startTs ?? 0;
}

export const RETENTION_LABELS = Object.freeze({ normal: '不加重', longer: '想多留一阵', longest: '想留很久' });
const RETENTION_FACTORS = Object.freeze({ normal: 1, longer: 2, longest: 4 });

/** 独立于反馈：不刷新年龄、不改原始稳定性或反馈次数，可随时撤回。 */
export function setRetention(cwd, ep, level, env = process.env) {
  if (!cwd || !Object.hasOwn(RETENTION_FACTORS, level) || !Number.isSafeInteger(ep?.from)
      || !Number.isSafeInteger(ep?.to) || ep.from < 0 || ep.to < ep.from) return null;
  const key = keyOf(ep);
  if (!key) return null;
  try {
    if (!store.loadIndex(cwd, env).some((row) => keyOf(row) === key)) return null;
    const data = load(cwd, env);
    const existing = waitEntry(data, key);
    if (level === 'normal' && !existing?.retention) return { key, level };
    const next = { ...existing };
    if (level === 'normal') delete next.retention;
    else next.retention = level;
    const updated = { ...data };
    if (Object.keys(next).length) updated[key] = next;
    else delete updated[key];
    return save(cwd, env, updated) ? { key, level } : null;
  } catch {
    return null;
  }
}

/** 记忆还「记得住」多少（0~1）：幂律衰减。 */
export function retrievabilityOf(cwd, ep, now = Date.now(), env = process.env) {
  if (!ep) return 1;
  const ref = refreshTsOf(cwd, ep, env) || now;
  const ageDays = Math.max(0, (now - ref) / 86400000);
  const level = growthOf(cwd, ep, env).retention;
  const factor = Object.hasOwn(RETENTION_FACTORS, level) ? RETENTION_FACTORS[level] : 1;
  const H = 45 * stabilityOf(cwd, ep, env) * factor;
  return Math.pow(1 + ageDays / Math.max(1, H / 3), -0.5);
}

/** 有效重量：原始重量 × 可记起度 × 反馈系数。prime / 回放用。 */
export function effectiveWeightOf(cwd, ep, now = Date.now(), env = process.env) {
  const base = Number(ep?.weight) || 0;
  return base * retrievabilityOf(cwd, ep, now, env) * boostOf(cwd, ep, env);
}

/** 主动浮起一次：记在 growth 里，浮了没人接下次就往后排。 */
export function recordPrimeShown(cwd, eps, env = process.env) {
  if (!cwd || !Array.isArray(eps) || !eps.length) return 0;
  try {
    const data = load(cwd, env);
    const now = Date.now();
    let n = 0;
    for (const ep of eps) {
      const k = keyOf(ep);
      if (!k) continue;
      const e = waitEntry(data, k, true);
      e.primeShown = (Number(e.primeShown) || 0) + 1;
      e.lastPrimeAt = now;
      n += 1;
    }
    if (n) save(cwd, env, data);
    return n;
  } catch {
    return 0;
  }
}

/** 夜间回放加固：只涨牢固度，不伪造「有效反馈」。 */
export function reinforce(cwd, ep, amount = 0.6, env = process.env) {
  if (!cwd || !ep) return null;
  const k = keyOf(ep);
  if (!k) return null;
  try {
    const data = load(cwd, env);
    const e = waitEntry(data, k, true);
    const s = Number.isFinite(e.stability) ? e.stability : 1;
    e.stability = Math.min(400, Math.max(1, s) + Math.max(0, Number(amount) || 0.6));
    e.replays = (Number(e.replays) || 0) + 1;
    e.lastReplay = Date.now();
    e.updatedAt = Date.now();
    save(cwd, env, data);
    return { key: k, ...e };
  } catch {
    return null;
  }
}

export function growthOf(cwd, ep, env = process.env) {
  if (!cwd || !ep) return {};
  try {
    const k = keyOf(ep);
    return k ? { ...(load(cwd, env)[k] || {}) } : {};
  } catch {
    return {};
  }
}

export function allGrowth(cwd, env = process.env) {
  try { return load(cwd, env); } catch { return {}; }
}

/** 给 CLI / 自检看：某段被找到过几次。 */
export function countOf(cwd, ep, env = process.env) {
  return Number(growthOf(cwd, ep, env).hits) || 0;
}
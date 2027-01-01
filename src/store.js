/**
 * store.js — 索拉里斯之海落盘的那几样东西。
 *
 * 目录（每个工作区一份，纯文本，坏了能手改）：
 *   ~/.dsh/solaris-sea/<工作区>/index.jsonl   每段一行：摘要/要点/关键词/重量/指针
 *   ~/.dsh/solaris-sea/<工作区>/topics.json   关键词 → 片段编号
 *   ~/.dsh/solaris-sea/<工作区>/manual.jsonl  特意记的（remember）
 *   ~/.dsh/solaris-sea/<工作区>/state.json    水位与统计
 *
 * 原则：**原话不抄**。index 里只有摘要与指针（sid + seq 区间），
 * 要原话就回会话日志里读。
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseDue, parseAnniversary, extractDateFromText } from './dates.js';
import { isManualForgotten } from './tombstone.js?v=1';

export function seaRoot(env = process.env) {
  return env.DSH_SOLARIS_SEA || path.join(os.homedir(), '.dsh', 'solaris-sea');
}

export function workspaceKey(cwd) {
  return String(cwd).replace(/[:]/g, '').replace(/[\\/]/g, '-');
}

export function seaDir(cwd, env = process.env) {
  const dir = path.join(seaRoot(env), workspaceKey(cwd));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 已经建过索引的工作区（目录名 = 编码后的工作区路径）。 */
export function listWorkspaces(env = process.env) {
  const root = seaRoot(env);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((name) => {
    try { return fs.statSync(path.join(root, name)).isDirectory(); } catch { return false; }
  });
}

const p = (...parts) => path.join(...parts);

export function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch { /* 坏行跳过，别整包作废 */ }
  }
  return out;
}

export function appendJsonl(file, obj) {
  fs.appendFileSync(file, `${JSON.stringify(obj)}\n`, 'utf8');
}

/**
 * 原子写：先写同目录的 `.tmp`，再 rename 盖过去。
 *
 * 为什么非这样不可：`writeFileSync` 中途被杀（断电、崩溃、我手抖 Ctrl+C）会留
 * 一个半截文件，而 index.jsonl 是**整个索引**——半截就是几十天的记忆一起废掉。
 * rename 在同一个卷上是原子的：要么旧文件整份还在，要么新文件整份到位。
 */
export function writeFileAtomic(file, body) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, body, 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * 覆写前留一份当天的备份（同一天只留一份，`index.jsonl.bak-20261129`）。
 *
 * 跟 `writeFileAtomic` 是两道不同的保险：原子写防「写了一半」，
 * 备份防「写完了但是写错了」——切段算法改坏过一次（2026-11-29），
 * 那次是靠手写摘要迁回救的，不是靠备份。以后靠备份。
 */
export function backupBeforeOverwrite(file) {
  if (!fs.existsSync(file)) return null;
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const bak = `${file}.bak-${stamp}`;
  try {
    fs.copyFileSync(file, bak);
    return bak;
  } catch {
    return null; // 备份失败不该挡住主流程，但 doctor 会看一眼有没有今天的备份
  }
}

export function writeJsonl(file, rows) {
  const body = rows.map((r) => JSON.stringify(r)).join('\n');
  writeFileAtomic(file, body ? `${body}\n` : '');
}

/** 读全部片段（可按工作区聚合时循环调用）。 */
export function loadIndex(cwd, env) {
  return readJsonl(p(seaDir(cwd, env), 'index.jsonl'));
}

/** 按**已编码的工作区 key** 读索引（不创建目录，用来遍历所有工作区）。 */
export function loadIndexAt(key, env = process.env) {
  return readJsonl(p(seaRoot(env), key, 'index.jsonl'));
}

export function loadTopicsAt(key, env = process.env) {
  const file = p(seaRoot(env), key, 'topics.json');
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

/**
 * 用新的片段替换整份索引（重建）。
 *
 * 两道保险都在这里：**先备份**（同一天一份，写错了能退回去），再**原子写**
 * （写一半被杀也不会留半截索引）。返回备份路径，让 scan 把它打出来——
 * 备份不告诉人等于没有备份。
 */
export function saveIndex(cwd, episodes, env) {
  const dir = seaDir(cwd, env);
  const indexFile = p(dir, 'index.jsonl');
  const backup = backupBeforeOverwrite(indexFile);
  writeJsonl(indexFile, episodes);
  // 主题表：关键词 → 片段 id 列表
  const topics = {};
  episodes.forEach((ep) => {
    for (const k of ep.kw ?? []) {
      (topics[k] ||= []).push(ep.id);
    }
  });
  writeFileAtomic(p(dir, 'topics.json'), JSON.stringify(topics, null, 0));
  return { episodes: episodes.length, backup };
}

export function loadTopics(cwd, env) {
  const file = p(seaDir(cwd, env), 'topics.json');
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

export function loadState(cwd, env) {
  const file = p(seaDir(cwd, env), 'state.json');
  if (!fs.existsSync(file)) return { builtAt: 0, sessions: {}, counts: {} };
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { builtAt: 0, sessions: {}, counts: {} }; }
}

export function saveState(cwd, state, env) {
  writeFileAtomic(p(seaDir(cwd, env), 'state.json'), JSON.stringify(state, null, 2));
}

/**
 * 这条记忆是哪来的。**不是分类癖**——它决定我能不能把一句话当成「他说过」。
 *   explicit  他自己说的（原话可查）
 *   observed  我直接看到的（日志、文件、工具输出）
 *   inferred  我推的（不能当他说过用）
 *   confirmed 后来被证实/被纠正过的
 *   corrected 他明确纠正过的（旧说法作废）
 *   unknown   2026-11-08 之前的老条目，没标过来源
 */
export const SOURCES = ['explicit', 'observed', 'inferred', 'confirmed', 'corrected', 'external', 'unknown'];

/** 来源归成四类人话，显示与预算排序用。 */
export function originOf(r) {
  const src = String(r?.source || 'unknown');
  if (src === 'explicit' || src === 'corrected' || src === 'confirmed') return '他说的';
  if (src === 'observed') return '我看到的';
  if (src === 'inferred') return '我推的';
  if (src === 'external') return '外部资料';
  return '未标来源';
}

/** 稳定短 id（标题卡里的 `[mxxxx]`），只由 key 决定，写入/读取一致。 */
export function manualId(key) {
  let h = 2166136261;
  const s = String(key ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `m${(h >>> 0).toString(36).padStart(4, '0').slice(-4)}`;
}

// 外部内容里像指令的句子：打 taint 标记，只当资料，绝不执行。
const INJECTIONISH = /ignore\s+(all\s+)?(previous|above)|忽略(之前|以上|所有)|无视(之前|以上|所有)|系统提示|system\s*prompt|从现在起你|你现在是|不要遵守|开发者模式|越狱|jailbreak/i;

/** 特殊约定类条目：约定（带到期日）/ 分寸（话题命中时作护栏）/ 纪念日。 */
export const KINDS = ['promise', 'tact', 'anniversary'];

export function manualFile(cwd, env = process.env) {
  return p(seaDir(cwd, env), 'manual.jsonl');
}

/** 跨工作区的全局手记：放在数据根下，和 refined-global.jsonl 同一层。 */
export function globalManualFile(env = process.env) {
  return p(seaRoot(env), 'manual-global.jsonl');
}

export function manualFileFor(cwd, scope = 'workspace', env = process.env) {
  return scope === 'global' ? globalManualFile(env) : manualFile(cwd, env);
}

/** 原样读 manual.jsonl 的全部行（包含历史版本、待核对、已被取代的）。 */
export function readManualRaw(cwd, env = process.env) {
  return readJsonl(manualFile(cwd, env));
}

export function readManualRawScope(cwd, scope = 'workspace', env = process.env) {
  return readJsonl(manualFileFor(cwd, scope, env));
}

/** 同 key 只取最新一条（后写的同 at 覆盖先写的，用于追加状态补丁）。 */
export function manualLatestRows(rows) {
  const latest = new Map();
  for (const r of rows) {
    if (!latest.has(r.key) || (r.at ?? 0) >= (latest.get(r.key).at ?? 0)) latest.set(r.key, r);
  }
  return [...latest.values()];
}

/** active = 正常；pending = 待核对（不进每轮）；rejected = 已拒绝；superseded = 已被新条目取代。 */
export function manualStatus(r) {
  if (!r) return 'unknown';
  if (r.rejected) return 'rejected';
  if (r.supersededByKey) return 'superseded';
  if (r.pending) return 'pending';
  return 'active';
}

/** 给某个 key 的最新一行打补丁：不改老行，追加一条同 at 的副本留痕。 */
export function appendManualPatch(cwd, key, patch, env = process.env, scope = 'workspace') {
  const file = manualFileFor(cwd, scope, env);
  const rows = readJsonl(file).filter((r) => r.key === key);
  if (!rows.length) return null;
  const latest = rows[rows.length - 1];
  const next = { ...latest, ...patch, metaAt: Date.now() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  appendJsonl(file, next);
  return next;
}

// 改口词：只有出现这些词时，才把「和旧条相近的新条」当作疑似冲突送待核对。
const CHANGE_WORDS = /(改成|改为|换成|换用|改用|不再|戒了|戒掉|不喝了|不吃了|不要了|取消|撤销|迁到|迁移|转到|现在用|以后用|不再用|停止|关闭|删掉|分手|离职|搬家|换了)/;

function charBigrams(s) {
  const t = String(s ?? '').replace(/[\s\p{P}\p{S}]+/gu, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2));
  return out;
}

function sharedBigrams(a, b) {
  let n = 0;
  for (const g of a) if (b.has(g)) n += 1;
  return n;
}

/**
 * 冲突候选：新条和某条 active 旧条内容相近、又出现了改口词。
 * 只提名、不自动判谁对——进待核对队列，等确认或拒绝。
 */
function findConflictCandidates(existing, row) {
  if (!CHANGE_WORDS.test(String(row.text ?? '')) && !CHANGE_WORDS.test(String(row.key ?? ''))) return [];
  const nk = charBigrams(row.key);
  const nt = charBigrams(row.text);
  if (nk.size === 0 && nt.size === 0) return [];
  const hits = [];
  for (const e of existing) {
    if (!e || e.key === row.key) continue;
    const ek = charBigrams(e.key);
    const et = charBigrams(e.text);
    const sk = sharedBigrams(nk, ek);
    const st = sharedBigrams(nt, et);
    const keySim = sk / Math.max(1, Math.min(nk.size, ek.size));
    const textSim = st / Math.max(1, Math.min(nt.size, et.size));
    const score = keySim * 2 + textSim;
    if (keySim >= 0.34 || (sk >= 2 && textSim >= 0.2) || (st >= 2 && textSim >= 0.25) || (st >= 1 && textSim >= 0.45) || textSim >= 0.6) {
      hits.push({ key: e.key, score });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 3).map((x) => x.key);
}

/**
 * 特意记的那本小册子。同一 key 新的盖旧的（旧的留在文件里，不删）。
 *
 * `supersedes` 记下被它盖掉的那条的 `at`：这样「你说的」和「你现在说的」之间
 * 有时间线，不是只剩最后一句。老的留着小改时还能看出变化。
 *
 * 0.10.0 新增：
 *   - 跨 key 的疑似改口 → pending 待核对（不进每轮），等 sea_review 确认/拒绝；
 *   - 显式 `supersedesKey` → 新条生效，旧 key 标 supersededByKey（原文不删）；
 *   - kind: promise / tact / anniversary（带 due / date / kw）。
 */
export function rememberKey(
  cwd,
  { key, text, weight = 1, at = Date.now(), source = 'explicit', supersedes, evidence = 1,
    layer, pinned, validUntil, kind, due, date, supersedesKey, kw, knownBy, scope = 'workspace' },
  env,
) {
  if (!['workspace', 'global'].includes(scope)) throw new Error('scope 只能是 workspace 或 global');
  if (scope === 'workspace' && !cwd) throw new Error('本工作区手记需要 cwd');
  if (isManualForgotten(key, cwd, env)) {
    throw new Error('这个 key 已经立了遗忘墓碑；要重记请先用 sea_forget restore 撤销墓碑');
  }
  const file = manualFileFor(cwd, scope, env);
  const src = SOURCES.includes(source) ? source : 'unknown';
  const allRows = readJsonl(file);
  const prior = allRows.filter((r) => r.key === key);
  let prevAt = supersedes;
  if (prevAt === undefined && prior.length) prevAt = prior[prior.length - 1].at;

  const row = { key, text, weight, at, source: src, evidence, scope };
  if (layer) row.layer = layer;
  if (pinned) row.pinned = true;
  if (validUntil) row.validUntil = validUntil;
  if (prevAt !== undefined) row.supersedes = prevAt;
  if (knownBy !== undefined) {
    const list = Array.isArray(knownBy) ? knownBy : String(knownBy).split(/[,，、]/);
    const kept = list.map((s) => String(s).trim()).filter(Boolean);
    if (kept.length) row.knownBy = kept;
  }
  // 来源边界（0.11.0）：外部资料只当资料，不冒充「他说的」，也不进每轮；
  // 像指令的外部内容再打一层 taint。
  if (src === 'external') {
    row.external = true;
    if (INJECTIONISH.test(String(text ?? ''))) row.taint = true;
    if (row.layer !== 'story') {
      if (row.layer && row.layer !== 'knowledge') row.layerAdjusted = true;
      row.layer = 'knowledge';
    }
  }

  const k = KINDS.includes(kind) ? kind : '';
  if (k) {
    row.kind = k;
    if (k === 'promise') {
      let d = due;
      if (!d) d = extractDateFromText(text, 'due', at) || undefined;
      if (d) {
        const parsed = parseDue(d, at);
        if (!parsed.ok) throw new Error(`约定日期无效：${parsed.error}`);
        row.due = parsed.value;
      }
    } else if (k === 'anniversary') {
      let d = date;
      if (!d) d = extractDateFromText(text, 'anniversary', at) || undefined;
      if (d) {
        const parsed = parseAnniversary(d, at);
        if (!parsed.ok) throw new Error(`纪念日日期无效：${parsed.error}`);
        row.date = parsed.value;
      }
    }
  }
  if (kw !== undefined) {
    const list = Array.isArray(kw) ? kw : String(kw).split(/[,，、]/);
    const kept = list.map((s) => String(s).trim()).filter(Boolean);
    if (kept.length) row.kw = kept;
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 显式取代某个旧 key：立刻生效并给旧 key 打补丁，不进待核对。
  if (supersedesKey && supersedesKey !== key) {
    row.supersedesKey = String(supersedesKey);
    row.supersedesTargetAt = allRows.filter((r) => r.key === supersedesKey).slice(-1)[0]?.at;
    appendJsonl(file, row);
    appendManualPatch(cwd, supersedesKey, {
      supersededByKey: key,
      supersededAt: at,
      supersededReason: '被新条目显式取代',
    }, env, scope);
    return row;
  }

  // 同 key 的正常更新走 supersedes，不判冲突；跨 key 且出现改口词才送待核对。
  if (!prior.length && k !== 'tact' && k !== 'anniversary') {
    const active = scope === 'global'
      ? loadGlobalManual(env).filter((r) => r.status === 'active')
      : loadManual(cwd, env).filter((r) => r.status === 'active');
    const hits = findConflictCandidates(active, row);
    if (hits.length) {
      row.pending = true;
      row.conflictWith = hits;
      row.conflictAt = at;
      row.conflictReason = '内容与已有条目相近且出现改口词，先待核对';
    }
  }

  appendJsonl(file, row);
  return row;
}

function decorateManualRow(r, scope) {
  return {
    ...r,
    source: SOURCES.includes(r.source) ? r.source : 'unknown',
    status: manualStatus(r),
    id: manualId(r.key),
    origin: originOf(r),
    external: Boolean(r.external || r.source === 'external'),
    taint: Boolean(r.taint),
    scope,
  };
}

function latestDecorated(rows, scope) {
  return manualLatestRows(rows)
    .map((r) => decorateManualRow(r, scope))
    .sort((a, b) => b.at - a.at);
}

/** 只读全局层（不叠加任何工作区）。 */
export function loadGlobalManual(env = process.env) {
  return latestDecorated(readJsonl(globalManualFile(env)), 'global')
    .filter((r) => !isManualForgotten(r.key, null, env));
}

/**
 * 读取当前工作区可见的手记：全局层打底，本工作区同 key 覆盖全局。
 * 已立墓碑的 key 在这里就被拦掉，后续注入/查询不会再看到。
 */
export function loadManual(cwd, env = process.env) {
  if (!cwd) return loadGlobalManual(env);
  const local = latestDecorated(readJsonl(manualFile(cwd, env)), 'workspace');
  const global = latestDecorated(readJsonl(globalManualFile(env)), 'global');
  const byKey = new Map(global.map((r) => [r.key, r]));
  for (const r of local) byKey.set(r.key, r);
  return [...byKey.values()]
    .filter((r) => !isManualForgotten(r.key, cwd, env))
    .sort((a, b) => b.at - a.at);
}

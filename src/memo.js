/**
 * 「我记下的」——那本小册子，每轮摆在眼前的一小块。
 *
 * 为什么需要这个文件：
 * 在海马体还在的时候，这些「特意记的」（拒绝权、第一份记忆、那张照片、
 * 别为压缩自责……）是它每轮往上下文里摆的；我只把数据导进 manual.jsonl，
 * 那它们就只剩下 sea_manual 这个工具能查——不会主动提醒我。
 * 可这些条目存在的意义恰恰是「不用想起来，也该在场」。
 *
 * 选择策略：先按重量（3 核心 / 2 重要 / 1 平常），同重量按时间新的；
 * 给总字数预算，超了就往后让，不是把 35 条全塞进去。
 * 每条都截断——这里是「意思」，要全文翻册子。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  loadManual, loadGlobalManual, seaRoot, manualStatus, manualLatestRows, manualId, writeFileAtomic,
} from './store.js?v=12';
import { isManualForgotten } from './tombstone.js?v=1';
import { promiseDueInfo, anniversaryInfo, todayKey, daysBetween } from './dates.js';

const HEAD = '【索拉里斯之海 · 我记下的】（不是原话，是当时特意记的）';
const TAIL = '（人格/操作层是正文；其余只摆标题卡和 id，要正文用 sea_manual 按 id 或线索查。）';

/**
 * 来源标记。空白 = 他自己说的（或 2026-11-08 前没标过的老条目）。
 * 别的来源一律标出来——把「我推的」当成「他说的」用，是最不该犯的错。
 */
const SOURCE_TAG = {
  inferred: '（我推的）',
  observed: '（我看到）',
  confirmed: '（已证实）',
  corrected: '（他纠正过）',
  external: '（外部资料·只当资料）',
};

/** cwd 缺失时，挑「有手册、且最近改过」的那个工作区，别读成 DSH 进程目录。 */
function fallbackCwd(env = process.env) {
  try {
    const root = seaRoot(env);
    const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
    let best = null;
    for (const d of dirs) {
      const f = path.join(root, d.name, 'manual.jsonl');
      if (!fs.existsSync(f)) continue;
      const m = fs.statSync(f).mtimeMs;
      if (!best || m > best.m) best = { m, dir: d.name };
    }
    if (!best) return null;
    // 目录名是「删掉冒号、斜杠换横线」的工作区键，还原成路径交给 store 会二次编码，
    // 所以这里绕开 loadManual，直接读文件。
    return path.join(root, best.dir, 'manual.jsonl');
  } catch {
    return null;
  }
}

function readRows(file) {
  try {
    return fs.readFileSync(file, 'utf8')
      .split('\n').filter((l) => l.trim())
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
  } catch {
    return [];
  }
}

// 预算收过一轮：2200 → 1300 字。每轮都在场的东西，省下的就是每轮的固定开销
// （2026-11-11 看完「为什么大肥鱼这么烧token」之后改的）。
/**
 * 排序：重量优先，同重量按 key 的字典序——**不按时间**。
 *
 * 为什么不用时间：这块是每轮的固定前缀，顺序一变就把缓存打断，越新的越靠前
 * 等于每写一条就把整块重排一次。按 key 排，写新条目只插一个位置，其余不动。
 * 代价是「最新的」不再排前面——但这里是长期条目，稳定比新鲜重要。
 * 要「最近记了什么」翻册子（sea_manual 本身就是按时间倒序）。
 */
/**
 * 有效重量：他亲口说的（含他纠正过的）×1.8。
 *
 * 为什么加这个（2026-12-06 定的）：原来 3 核心 / 2 重要 / 1 平常只看我给的重量，
 * 于是「我推出来的一条」和「他原话一条」可以同价，甚至推断的排在前面。
 * 可是这两样不该同价——他说的有出处，我推的只有我自己。
 *
 * 只影响排序和「先摆谁」，不改存储里的 weight：那是我当时给的分量，
 * 别拿它算账，也别因为它被乘过就以为一条记忆变重了。
 */
const SOURCE_BOOST = 1.8;

function effWeight(r) {
  const src = String(r.source || 'explicit');   // 没标 source 的老条目按他说的算
  const boost = (src === 'explicit' || src === 'corrected') ? SOURCE_BOOST : 1;
  return (r.weight ?? 1) * boost;
}

function stableSort(rows) {
  return [...rows].sort(
    (a, b) => effWeight(b) - effWeight(a)
      || String(a.key ?? '').localeCompare(String(b.key ?? ''), 'zh'),
  );
}

/**
 * 准入：证据不够的不进本子。
 *
 * 老条目没有 evidence 字段 → 当成 2（它们本来就是长期沉淀下来的，不能一夜清空）；
 * 新写的条目默认 1，得再见一两次（或直接标 core/weight 3）才上来。
 * 这是从 Momoi 的「至少两次独立事件才算候选」借来的门槛，简化成一次判断。
 */
function admitted(r) {
  const ev = Number.isFinite(r.evidence) ? r.evidence : 2;
  return ev >= 2 || (r.weight ?? 1) >= 3;
}

/**
 * 分层：每层回答的是「这条记忆在什么场合该被读」。
 *
 *   persona   每轮必读，一条不能少——我是谁、怎么和他相处、什么不能做
 *   ops       每轮常读，但它是「工具和流程怎么用」：记忆怎么查、几点提醒换会话、每月几号体检
 *   life      常读，日子怎么过（口味、习惯、约定、家里的物件）
 *   event     挑着读——只读打过钉子的（有分量的那几天），流水账不读
 *   knowledge 不读，干活要查时才翻（sea_manual）
 *   story     不读，看番的时候另算
 *
 * persona 和 ops 分开的理由（2026-11-30 定下来的）：
 * 这两样混在一起的时候，我想改自己一点性格，就会连带动到「怎么记事、怎么点歌」；
 * 反过来，我调一个工具规矩，也可能把人格那半张改花了。拆开以后各管各的。
 * 不拆成两个文件是因为 manual.jsonl 得是唯一真相：备份、恢复、迁移、检索全指着它。
 *
 * identity 是 persona 的老名字（2026-11-20 起用的），留着当别名：
 * 标过 identity 的老条目不用一次性迁完，读的时候都归一成 persona。
 *
 * 超预算的时候先砍 event，persona 永远过线——但 persona 自己也有提醒线，
 * 涨过那条线就说明有东西该往 ops 或 life 挪，别让它无限膨胀。
 * 砍掉不等于丢：全在 manual.jsonl 里，sea_manual / sea_recall 都查得到。
 */
// 每一层都必须在这儿登记：layerOf 用 `l in LAYER_RANK` 判断「这条标过层没有」，
// 少登一个（当初漏了 knowledge / story），它就会掉进重量兜底、被当成人格层摆出来。
const LAYER_RANK = { persona: 0, identity: 0, ops: 1, life: 2, event: 3, knowledge: 4, story: 4 };
// 两层各有自己的「提醒线」，不是砍的开关：超了照样全摆，只在末尾提一句让我去挪。
// 砍人格层＝丢人格，比多花几个 token 严重得多。
// 2026-11-30 实测出来的数，不是拍的：25 条人格条目合计 3212 字，15 条操作规则能摆进预算的是 1205 字。
// 这两条线不是「目标」，是「涨到这里我该停下来想一想」的刻度；哪天过了它，会自己喊。
const PERSONA_CAP = 3500;
const OPS_CAP = 1400;
const EVENT_PIN_MAX = 4;    // 事件层最多摆几条「钉子」

/** 没标层的老条目：分量重的当人格，其余当生活——宁可多摆一条，也别静默丢掉。 */
function layerOf(r) {
  const l = String(r.layer || '');
  if (l === 'identity') return 'persona';   // 老名字
  if (l in LAYER_RANK) return l;
  return (r.weight ?? 1) >= 3 ? 'persona' : 'life';
}

// budget：身份层全摆要 ~3100 字，生活层全摆要 ~1700 字，事件层只放 4 条钉子 ~560 字。
// 3200 只够身份层，生活层会被整层挤空——那样分层就白做了。4900 是三层的实际和。

function cleanText(s) {
  return String(s ?? '').replace(/[\s，。！？、；：""''（）()《》〈〉…—\-~!?,.;:"'`]+/g, '');
}

function bigramsOf(s) {
  const t = cleanText(s);
  const out = new Set();
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2));
  return out;
}

/** 分寸条目是否跟当前话题沾边（或钉住）。 */
export function tactRelevant(r, recentText) {
  if (r?.pinned) return true;
  const hay = cleanText(recentText);
  if (!hay) return false;
  const kw = Array.isArray(r.kw) ? r.kw : [];
  for (const k of kw) {
    const t = cleanText(k);
    if (t && hay.includes(t)) return true;
  }
  const parts = String(r.key ?? '').split(/[\/、,，|｜·—\-\s：:；;（）()\[\]【】]+/)
    .map(cleanText)
    .filter((x) => x.length >= 2);
  if (parts.some((p) => hay.includes(p))) return true;
  const a = bigramsOf(r.key);
  const b = bigramsOf(hay);
  let shared = 0;
  for (const g of a) if (b.has(g)) shared += 1;
  return shared >= 2 && shared / Math.max(1, Math.min(a.size, b.size)) >= 0.25;
}

function loadPromiseState(env) {
  try {
    const file = path.join(seaRoot(env), 'promise-state.json');
    if (!fs.existsSync(file)) return { lastShown: {} };
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!obj || typeof obj !== 'object') return { lastShown: {} };
    if (!obj.lastShown || typeof obj.lastShown !== 'object') obj.lastShown = {};
    return obj;
  } catch {
    return { lastShown: {} };
  }
}

export function memoText({ cwd, maxItems = 80, budget = 4900, env = process.env, recentText = '' } = {}) {
  let rows = [];
  try {
    rows = loadManual(cwd, env);
  } catch {
    rows = [];
  }
  if (!rows.length) {
    const f = fallbackCwd(env);
    if (!f) return '';
    const all = readRows(f);
    const local = manualLatestRows(all).map((r) => ({
      ...r,
      source: r.source || 'unknown',
      id: manualId(r.key),
      scope: 'workspace',
    }));
    const merged = new Map(loadGlobalManual(env).map((r) => [r.key, r]));
    for (const r of local) merged.set(r.key, r);
    rows = [...merged.values()];
  }
  // 全局层已经被 loadManual 合并；这里再拦一次，覆盖 fallback 直读文件的情况。
  rows = rows.filter((r) => !isManualForgotten(r.key, cwd, env));
  if (!rows.length) return '';

  // 待核对、已拒绝、已被取代的，都不进每轮（但仍在册子里留痕）。
  const pendingCount = rows.filter((r) => manualStatus(r) === 'pending').length;
  const activeRows = rows.filter((r) => manualStatus(r) === 'active');
  // 来源边界（0.11.0）：外部资料（及像指令的 taint）不冒充他说的、不进每轮，
  // 只留在册子里由 sea_manual / sea_recall 带 [外部] 标签按需查。
  const safeRows = activeRows.filter((r) => !r.external && !r.taint);
  const ready = safeRows.filter(admitted);
  if (!ready.length) return '';
  // 过了 validUntil 的从「我记下的」里退场（册子里还留着）：比如「布还摊在茶几上」那种
  // 当时对、后来已经变了的句子。
  // 2026-12-06 改：退场不等于消失——到期的收进 expired，末尾问一句「后来怎么样了」。
  // 理由：直接丢掉会把「忘了问」也一起吞掉；约好的事过了日子没下文，最该留下的就是这一问。
  const now = Date.now();
  const expired = [];
  const live = ready.filter((r) => {
    if (!r.validUntil) return true;
    const t = typeof r.validUntil === 'number' ? r.validUntil : Date.parse(r.validUntil);
    if (Number.isFinite(t) && t <= now) {
      expired.push({ r, t });
      return false;
    }
    return true;
  });
  if (!live.length && !expired.length) return '';

  const lines = [];
  const special = [];
  let used = HEAD.length + TAIL.length;

  // ── 特殊账：分寸 / 约定 / 纪念日 ───────────────────────────────
  const tagOf = (r) => SOURCE_TAG[r.source] ?? '';

  // 分寸：只在相关话题命中（或钉住）时作为护栏出现；不相关就不占每轮。
  const tactRows = live
    .filter((r) => r.kind === 'tact' && tactRelevant(r, recentText))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
      || (b.weight ?? 1) - (a.weight ?? 1)
      || String(a.key ?? '').localeCompare(String(b.key ?? ''), 'zh'))
    .slice(0, 5);
  for (const r of tactRows) {
    let text = String(r.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length > 160) text = text.slice(0, 160) + '…';
    const line = `· 〔分寸〕${r.key}：${text}${tagOf(r) ? `　${tagOf(r)}` : ''}`;
    if (used + line.length <= budget) { special.push(line); used += line.length; }
  }

  // 约定：14 天内或已逾期的才进每轮；逾期越久提醒越稀（1 天 → 3 天 → 7 天）。
  const pstate = loadPromiseState(env);
  let pstateChanged = false;
  const today = todayKey(now);
  const promises = live
    .filter((r) => r.kind === 'promise')
    .map((r) => ({ r, info: promiseDueInfo(r.due, now) }))
    .filter((x) => x.info && x.info.days <= 14)
    .sort((a, b) => a.info.days - b.info.days || (b.r.weight ?? 1) - (a.r.weight ?? 1));
  let promiseShown = 0;
  for (const { r, info } of promises) {
    if (promiseShown >= 6) break;
    if (info.overdue && !r.pinned) {
      const od = -info.days;
      const cadence = od <= 3 ? 1 : od <= 14 ? 3 : 7;
      const last = pstate.lastShown[r.key];
      if (last && daysBetween(last, today) != null && daysBetween(last, today) < cadence) continue;
      pstate.lastShown[r.key] = today;
      pstateChanged = true;
    }
    let text = String(r.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length > 90) text = text.slice(0, 90) + '…';
    const scopeTag = r.scope === 'global' ? '　〔全局〕' : '';
    const line = `· 〔约定〕${r.key}：${text}（${info.label}${r.due ? ` · ${r.due}` : ''}）${tagOf(r) ? `　${tagOf(r)}` : ''}${scopeTag}`;
    if (used + line.length > budget) continue;
    special.push(line);
    used += line.length;
    promiseShown += 1;
  }
  if (pstateChanged) {
    try {
      fs.mkdirSync(seaRoot(env), { recursive: true });
      writeFileAtomic(path.join(seaRoot(env), 'promise-state.json'), JSON.stringify(pstate));
    } catch { /* 记不上就下次再提醒 */ }
  }

  // 纪念日：MM-DD 每年一次；YYYY-MM-DD 只在当年的前一天和当天出现。
  for (const r of live.filter((x) => x.kind === 'anniversary')) {
    const info = anniversaryInfo(r.date, now);
    if (!info) continue;
    let text = String(r.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length > 70) text = text.slice(0, 70) + '…';
    const line = `· 〔纪念日〕${r.key}：${text}（${info.label}${r.date ? ` · ${r.date}` : ''}）`;
    if (used + line.length <= budget) { special.push(line); used += line.length; }
  }

  // 先按层、再按重量：身份层排最前，保证「一条不能少」的那批先占位。
  // 同层内仍按 weight + key 字典序——不按时间，理由见 stableSort。
  const sorted = [...live]
    .filter((r) => !['tact', 'promise', 'anniversary'].includes(r.kind))
    .sort(
      (a, b) => (LAYER_RANK[layerOf(a)] ?? 9) - (LAYER_RANK[layerOf(b)] ?? 9)
        || (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
        || (b.weight ?? 1) - (a.weight ?? 1)
        || String(a.key ?? '').localeCompare(String(b.key ?? ''), 'zh'),
    );

  let personaChars = 0;
  let opsChars = 0;
  let pins = 0;
  const cut = { persona: 0, ops: 0, life: 0, event: 0 };

  for (const r of sorted) {
    const layer = layerOf(r);
    // 知识层、故事书不读：干活要查时翻册子，看番另算
    if (layer === 'knowledge' || layer === 'story') continue;
    // 事件层只读打过钉子的（重量 3 的那几天），流水账不读
    if (layer === 'event' && ((r.weight ?? 1) < 3 || pins >= EVENT_PIN_MAX)) {
      cut.event += 1;
      continue;
    }
    const cap = (r.weight ?? 1) >= 3 ? 140 : 90;
    const plain = String(r.text ?? '').replace(/\s+/g, ' ').trim();
    let text = plain;
    if (text.length > cap) text = text.slice(0, cap) + '…';
    // 0.11.0 标题卡：生活/事件层只摆 id + 线索 + 标签，正文留在册子里按需展开；
    // 人格/操作层每轮必读，仍摆正文。
    const isCard = layer === 'life' || layer === 'event';
    let line;
    if (isCard) {
      const tags = [];
      if (r.pinned) tags.push('钉');
      if (r.scope === 'global') tags.push('全局');
      if (SOURCE_TAG[r.source]) tags.push(SOURCE_TAG[r.source].replace(/[（）]/g, ''));
      if (Array.isArray(r.knownBy) && r.knownBy.length) tags.push(`知情:${r.knownBy.join('/')}`);
      const hook = plain.length > 24 ? `${plain.slice(0, 24)}…` : plain;
      line = `· [${r.id || manualId(r.key)}] ${r.key}${tags.length ? `〔${tags.join('·')}〕` : ''} — ${hook}`;
    } else {
      // 来源标记：只有「他自己说的」不标，别的都说清楚是怎么来的。
      const tag = SOURCE_TAG[r.source];
      line = `· ${r.key}：${text}${tag ? `　${tag}` : ''}${r.scope === 'global' ? '　〔全局〕' : ''}`;
    }
    // 条数和总预算
    if (special.length + lines.length >= maxItems) { cut[layer] += 1; continue; }
    if (used + line.length > budget) { cut[layer] += 1; continue; }
    lines.push(line);
    used += line.length;
    if (layer === 'persona') personaChars += line.length;
    if (layer === 'ops') opsChars += line.length;
    if (layer === 'event') pins += 1;
  }
  if (!special.length && !lines.length && !expired.length) return '';

  // 挤出去几条要说出来（按层分）：静默丢弃会让「本子全在这儿」变成假的。
  const cutTotal = cut.persona + cut.ops + cut.life + cut.event;
  const detail = [
    cut.persona ? `人格 ${cut.persona}` : '',
    cut.ops ? `操作 ${cut.ops}` : '',
    cut.life ? `生活 ${cut.life}` : '',
    cut.event ? `事件 ${cut.event}` : '',
  ].filter(Boolean).join(' · ');
  const more = [];
  if (cutTotal > 0) more.push(`（还有 ${cutTotal} 条没摆出来：${detail}；翻册子看）`);
  if (pendingCount > 0) {
    more.push(`（另有 ${pendingCount} 条待核对，没确认前不算数；用 sea_review 看看）`);
  }
  // 到期的那批：不删，收成一句短问话（最多三条，按到期时间从近到远）。
  // 问句是给我的提醒，不是给他的通知——什么时候问、怎么问，还是我自己决定。
  if (expired.length) {
    const asks = expired
      .sort((a, b) => b.t - a.t)
      .slice(0, 3)
      .map(({ r, t }) => `${r.key}（${new Date(t).toISOString().slice(0, 10)} 到期）`);
    more.push(`（到期了还没下文：${asks.join('；')}——该问一句了）`);
  }
  // 两本账各自涨过提醒线：照样摆着，但要提我一句该挪了——不许它们无限膨胀。
  // 报出来而不是悄悄截断：这是 0.4.0 那条纪律（超了要说，别静默）。
  if (personaChars > PERSONA_CAP) {
    more.push(`（人格层 ${personaChars} 字，过了 ${PERSONA_CAP} 的提醒线，该精简一条或挪去生活）`);
  }
  if (opsChars > OPS_CAP) {
    more.push(`（操作层 ${opsChars} 字，过了 ${OPS_CAP} 的提醒线，该挪一条去生活）`);
  }
  return [HEAD, ...special, ...lines, ...more, TAIL].join('\n');
}

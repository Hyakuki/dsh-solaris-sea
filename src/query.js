/**
 * query.js — 三个能力的实现（工具层只负责包壳）：
 *
 *   findEpisodes  按线索找片段（关键词 / 日期 / 原话片段）→ 给摘要 + 指针
 *   traceSentence 逐字取证：这句话在不在线上，是谁说的
 *   readOriginal  顺着指针回读原话
 *
 * 「逐字」这件事要老实：trace 用的是**去掉空白和标点后精确包含**的比较，
 * 不做同义、不做模糊。像「很像的一段」那种东西**不许**出现在取证结果里。
 */

/**
 * 依赖的 `/v=` 后缀是**热更新用的**，不是写着玩：
 * 插件启动后，我改 logs.js / store.js 里新增的导出，跑着的进程里还是老模块——
 * `hot()` 只能让 query.js 自己重新加载，它的静态 import 仍然走 node 缓存。
 * 给依赖也带上版本后缀，就能让整条链一起换新。
 * **改这两个文件时把版本号 +2 一下**（写错不会崩，只会用到旧的）。
 */
import fs from 'node:fs';
import { listAllSessions, listSessions, readSessionMessages } from './logs.js?v=3';
import { loadIndex, loadIndexAt, loadTopics, loadTopicsAt, loadManual, listWorkspaces, workspaceKey } from './store.js?v=12';
import { ensureFresh } from './refresh.js?v=7';
import * as rehearse from './rehearse.js?v=2';
import { isEpisodeForgotten, isMessageForgotten } from './tombstone.js?v=1';

/** 会话来源：给了 cwd 就只看那个工作区，否则全都要（插件里 cwd 常常是空的）。 */
function sessionsFor(cwd, env) {
  if (cwd) {
    const rows = listSessions(cwd, env);
    if (rows.length) return rows.map((s) => ({ ...s, ws: workspaceKey(cwd) }));
  }
  return listAllSessions(env).map((s) => ({
    ...s,
    ws: String(s.workspace ?? '').replace(/^--/, '').replace(/--$/, ''),
  }));
}

const norm = (s) => String(s || '')
  .replace(/\[表情:[^\]]*\]/g, '')
  .replace(/[\s\u3000]+/g, '')
  .replace(/[，。！？、；：""''（）()《》〈〉…—\-~!?,.;:"'`]+/g, '');

function dayKey(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtTime(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dayKey(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function whoOf(role) {
  return role === 'user' ? '他' : role === 'assistant' ? '我' : '工具';
}

/** 去掉空白和标点，同时记住每个保留字符在原串里的位置（用来精确标注高亮区间）。 */
function normMap(text) {
  const raw = String(text ?? '');
  let normed = '';
  const map = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (/[\s\u3000，。！？、；：""''（）()《》〈〉…—\-~!?,.;:"'`]/.test(ch)) continue;
    normed += ch;
    map.push(i);
  }
  return { normed, map };
}

/** 在原文里找一段词（忽略空白/标点差异），返回原文下标区间。 */
function findHighlight(text, phrase) {
  const raw = String(text ?? '');
  const p = String(phrase ?? '').trim();
  if (!raw || !p) return null;
  const idx = raw.indexOf(p);
  if (idx >= 0) return { start: idx, end: idx + p.length, exact: true };
  const { normed, map } = normMap(raw);
  const target = normMap(p).normed;
  if (!target) return null;
  const ni = normed.indexOf(target);
  if (ni < 0) return null;
  return { start: map[ni], end: map[ni + target.length - 1] + 1, exact: false };
}

/** 把一条消息切成句子并保留原文偏移（空行/换行也切开）。 */
function sentencesWithOffsets(text) {
  const raw = String(text ?? '');
  const out = [];
  const re = /[^\n。！？!?]+[。！？!?]*/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    let start = m.index;
    let end = m.index + m[0].length;
    while (start < end && /\s/.test(raw[start])) start += 1;
    while (end > start && /\s/.test(raw[end - 1])) end -= 1;
    if (end > start) out.push({ text: raw.slice(start, end), start, end });
  }
  return out;
}

/** 在一段里挑出与线索最相关的一句原话，带 seq 和字符区间。 */
function anchorFromMsg(msg, term, extraScore = 0) {
  const raw = String(msg.text ?? '');
  const t = norm(term);
  if (!raw || !t) return null;
  let best = null;
  for (const s of sentencesWithOffsets(raw)) {
    const ns = norm(s.text);
    if (!ns) continue;
    let score = 0;
    let exact = false;
    if (ns.includes(t)) { score = 2 + Math.min(1, t.length / 20); exact = true; }
    else {
      const loose = looseScore(s.text, term);
      if (loose < 0.6) continue;
      score = 1 + loose;
    }
    const roleBoost = msg.role === 'tool' ? 0.95 : 1.05;
    score = score * roleBoost + extraScore;
    if (!best || score > best.score) best = { s, score, exact };
  }
  if (!best) return null;
  const hit = findHighlight(raw.slice(best.s.start, best.s.end), term);
  return {
    seq: msg.seq,
    role: msg.role,
    who: whoOf(msg.role),
    when: fmtTime(msg.time),
    quote: best.s.text.slice(0, 160),
    truncated: best.s.text.length > 160,
    charStart: best.s.start,
    charEnd: best.s.end,
    matchStart: hit ? best.s.start + hit.start : null,
    matchEnd: hit ? best.s.start + hit.end : null,
    exact: best.exact,
    term,
  };
}

function locateAnchor(msgs, ep, terms) {
  if (!terms?.length) return null;
  let best = null;
  for (const msg of msgs) {
    if (msg.seq < ep.from || msg.seq > ep.to) continue;
    for (const term of terms) {
      const a = anchorFromMsg(msg, term);
      if (!a) continue;
      const priority = msg.role === 'user' ? 0.02 : msg.role === 'assistant' ? 0.01 : 0;
      const score = (a.exact ? 2 : 1) + priority;
      if (!best || score > best.score) best = { ...a, score };
    }
  }
  if (!best) return null;
  const { score: _score, ...anchor } = best;
  return anchor;
}

/**
 * 按线索找片段。
 * @param {object} o
 * @param {string} o.cwd 工作区
 * @param {string} [o.query] 线索：关键词或一句话
 * @param {string} [o.day] 只找某天（YYYY-MM-DD）
 * @param {number} [o.limit]
 * @param {string} [o.session] 只找某个会话
 */
/**
 * 决定「看哪些工作区」。
 *
 * 这里要防一种特别坑的情况：插件里传给我们的 `cwd` 常常是 **DSH 进程的目录**
 * （不是会话的工作区）。如果照着它去找，只会得到一个空索引，然后一路「什么都没找到」。
 * 所以：**给了 cwd 但那里没数据，就退回「全部工作区」**——
 * 宁可多看一点，也不要静悄悄地什么都找不到。
 */
function resolveIndex(cwd, env) {
  let index = [];
  const topicsList = [];
  if (cwd) {
    const ws = workspaceKey(cwd);
    index = loadIndex(cwd, env)
      .map((ep) => ({ ...ep, ws }))
      .filter((ep) => !isEpisodeForgotten(ep, env));
    if (index.length) {
      topicsList.push(loadTopics(cwd, env));
      return { index, topicsList };
    }
    index = [];
  }
  for (const key of listWorkspaces(env)) {
    const rows = loadIndexAt(key, env)
      .map((ep) => ({ ...ep, ws: key }))
      .filter((ep) => !isEpisodeForgotten(ep, env));
    if (rows.length === 0) continue;
    index.push(...rows);
    topicsList.push(loadTopicsAt(key, env));
  }
  return { index, topicsList };
}

/**
 * 索引里没命中时的兜底：直接下去翻原话。
 *
 * 为什么非要有这一层：索引只比 head / points / kw。head 是我手写的一句话，
 * 写的是「当时在干嘛」，往往会把这个词本身说丢——比如 11-01 早上那句
 * 原句里的说法被改写得太远，关键词就对不上，于是零命中。
 * **索引里没有，不等于线上没有。** 这种情况回答「没找到」是撒谎，
 * 代价也不大：只有零命中时才扫原话（一次 0.6 秒左右）。
 *
 * 返回的段带 rawHit / rawLines，让人一眼看出这是原话命中、不是摘要命中。
 */
/**
 * 原话里找词，必须容许「中间插了字」：
 * 搜「做噩梦」，线上原话是「做了个噩梦」——纯 includes 永远不中。
 * 所以字面命中算 1；否则按「单字覆盖 + 相邻双字覆盖」打折算分，过 0.6 才算。
 * 只在零命中兜底时用，宁可宽一点，也别再说一次「没找到」。
 */
function looseScore(text, term) {
  const t = norm(term);
  const s = norm(text);
  if (!t || !s) return 0;
  if (s.includes(t)) return 1;
  if (!/[\u4e00-\u9fff]/.test(t)) return 0;
  const chars = [...t];
  const hitChars = chars.filter((c) => s.includes(c)).length / chars.length;
  let bigrams = 0;
  for (let i = 0; i < chars.length - 1; i += 1) {
    if (s.includes(chars[i] + chars[i + 1])) bigrams += 1;
  }
  const biCov = chars.length > 1 ? bigrams / (chars.length - 1) : 1;
  // 光看覆盖率会放过「字都在、但散在各处」的假命中：搜「做噩梦」，一段里只要有
  // 「做的」和「梦里」就能凑到 0.6。所以必须至少有一对相邻的双字真的连在一起。
  if (bigrams === 0) return 0;
  const score = 0.6 * hitChars + 0.4 * biCov;
  return score >= 0.6 ? score : 0;
}

// 「谁说的」这条轴：只认这一段里这个人开过口（voices.he / me / tool）。
// 单聊里没有第三个人，「谁在场」没信息量；等群聊线并进来再说。
function voiceKey(who) {
  const s = String(who || '').trim();
  if (!s) return '';
  if (s === '他' || s === 'he' || s === 'user') return 'he';
  if (s === '我' || s === 'me' || s === 'assistant') return 'me';
  if (s === '工具' || s === 'tool') return 'tool';
  return '';
}

// 老索引没有 voices 字段：真有 who 过滤时，没这个字段的段一律不算命中——
// 宁可少给，也不能拿「不知道谁说的」冒充「他说的」。
function hasVoice(ep, voice) {
  if (!voice) return true;
  const v = ep.voices;
  if (!v) return false;
  return (v[voice] ?? 0) > 0;
}

function rawEpisodes(index, sessions, terms, limit, { session, day, voice, cwd, env }) {
  const bySid = new Map();
  for (const ep of index) {
    if (session && ep.sid !== session) continue;
    if (day && dayKey(ep.startTs) !== day) continue;
    if (voice && !hasVoice(ep, voice)) continue;
    const arr = bySid.get(ep.sid) ?? [];
    arr.push(ep);
    bySid.set(ep.sid, arr);
  }
  const found = new Map();
  for (const s of sessions) {
    const eps = bySid.get(s.sid);
    if (!eps || eps.length === 0) continue;
    for (const msg of readSessionMessages(s)) {
      const text = norm(msg.text);
      if (!text) continue;
      let best = 0;
      let bestTerm = '';
      for (const t of terms) {
        const sc = looseScore(text, t);
        if (sc > best) { best = sc; bestTerm = t; }
      }
      if (!best) continue;
      const ep = eps.find((e) => msg.seq >= e.from && msg.seq <= e.to);
      if (!ep) continue;
      const cur = found.get(ep.id) ?? { ep, lines: [], term: bestTerm, score: 0, anchor: null };
      const prevBest = cur.score;
      if (best > cur.score) { cur.score = best; cur.term = bestTerm; }
      const anchor = anchorFromMsg(msg, cur.term || bestTerm);
      if (anchor && (!cur.anchor || best >= prevBest)) cur.anchor = anchor;
      if (cur.lines.length < 3) {
        const who = whoOf(msg.role);
        cur.lines.push(`${fmtTime(msg.time)} ${who}：${msg.text.replace(/\s+/g, ' ').slice(0, 70)}`);
      }
      found.set(ep.id, cur);
    }
  }
  const items = [...found.values()].map(({ ep, lines, term, score, anchor }) => {
    let boost = 1;
    try { if (cwd) boost = rehearse.boostOf(cwd, ep, env); } catch { /* 忽略 */ }
    const why = [`原话含「${term}」${score >= 1 ? '（精确）' : `（近似 ${score.toFixed(2)}）`}`];
    if (boost >= 1.05) why.push(`反馈加成×${boost.toFixed(2)}`);
    else if (boost <= 0.95) why.push(`反馈降权×${boost.toFixed(2)}`);
    return {
      ...ep,
      when: fmtTime(ep.startTs),
      day: dayKey(ep.startTs),
      score: score * boost,
      baseScore: score,
      match: 'strong',
      why,
      rawHit: true,
      matched: term,
      rawLines: lines,
      anchor,
    };
  });
  return items
    .sort((a, b) => b.score - a.score || b.rawLines.length - a.rawLines.length || b.weight - a.weight)
    .slice(0, limit);
}

// 从会话日志里捞这一段的头两句原话。
// 为什么要有：我常把 head/points（我写的摘要）当成「他真说过的话」——
// 2026-12-07 那次就是拿条目去答「围裙做好了」，读歪了。
// 只取 user / assistant 的句子；工具输出不算「原话」。
// 会话消息按文件缓存：同一个会话在一次检索里会被好几段同时命中，
// 不缓存就会把同一个几十兆的日志读好几遍（实测一次检索 5 秒，几乎全花在这儿）。
// 判据用 size+mtime，日志一更新就自动失效；最多留 8 个，免得内存越吃越多。
const _msgsByFile = new Map();
function msgsOf(s) {
  const file = s.file || s.path || s.logFile;
  if (!file) return readSessionMessages(s);
  let stamp;
  try {
    const st = fs.statSync(file);
    stamp = `${st.size}:${st.mtimeMs}`;
  } catch {
    return readSessionMessages(s);
  }
  const hit = _msgsByFile.get(file);
  if (hit && hit.stamp === stamp) return hit.msgs;
  const msgs = readSessionMessages(s);
  if (_msgsByFile.size >= 8) _msgsByFile.delete(_msgsByFile.keys().next().value);
  _msgsByFile.set(file, { stamp, msgs });
  return msgs;
}

function originalLines(ep, sessions, max = 2, width = 80) {
  const s = sessions.find((x) => x.sid === ep.sid);
  if (!s) return [];
  const out = [];
  for (const msg of msgsOf(s)) {
    if (msg.seq < ep.from || msg.seq > ep.to) continue;
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const t = String(msg.text || '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    out.push(`${msg.role === 'user' ? '他' : '我'}：${t.slice(0, width)}`);
    if (out.length >= max) break;
  }
  return out;
}


export function findEpisodes({ cwd, query, day, limit = 6, session, who }, env) {
  const voice = voiceKey(who);
  // 先保证索引是新的：全量重建实测 0.6~1 秒，第二次调用 2 毫秒（不重建）。
  // 这一步放在这里，就不用再指望「谁记得去跑 scan」。
  try { ensureFresh(env); } catch { /* 刷新失败也要能检索旧索引 */ }
  const { index, topicsList } = resolveIndex(cwd, env);
  const sessions = sessionsFor(cwd, env);

  // 线索要**拆成词**再比：一句「缓存 token 计费」整体拿去比 keywords，
  // 永远比不上（没有哪个关键词等于这一整句）。第一版就栽在这儿。
  // 拆开之后按「命中几个词」打分排序，才知道哪段最贴。
  const terms = String(query || '')
    .split(/[\s,，。、；;：:!！?？/|]+/)
    .map(norm)
    .filter((t) => t.length >= 2);
  const allTerms = terms.length ? terms : [];

  // 0.11.0：可解释召回——每条记下「为什么被翻出来」；分数断崖砍掉明显弱尾。
  const info = new Map(); // id -> { score, reasons[] }
  // strong 记「真命中」：关键词完全相等、或摘要/要点里字面出现。
  // 只有「沾边」的段落在下面会被标成弱匹配——不标出来，弱命中就会把
  // 「没找到」伪装成「找到了」。
  const strong = new Set();
  const bump = (id, n = 1, isStrong = false, reason = '') => {
    const cur = info.get(id) || { score: 0, reasons: [] };
    cur.score += n;
    if (reason && !cur.reasons.includes(reason)) cur.reasons.push(reason);
    info.set(id, cur);
    if (isStrong) strong.add(id);
  };
  // 分数断崖：最高分以下太弱的尾巴砍掉（至少留 3 条，免得只剩一条孤证）。
  const applyScoreCliff = (list, scoreOf) => {
    if (!allTerms.length || list.length <= 3) return list;
    const top = Math.max(...list.map(scoreOf));
    if (!(top > 0)) return list;
    return list.filter((ep, i) => i < 3 || scoreOf(ep) >= top * 0.7);
  };

  for (const topics of topicsList) {
    for (const [kw, ids] of Object.entries(topics)) {
      const k = norm(kw);
      if (!k) continue;
      for (const term of allTerms) {
        if (k.includes(term) || term.includes(k)) {
          const w = k === term ? 2 : 1; // 完全相等比"沾边"更值钱
          const why = k === term
            ? `话题「${kw}」完全命中(+${w})`
            : `话题「${kw}」沾边(+${w})`;
          for (const id of ids) bump(id, w, k === term, why);
        }
      }
    }
  }
  for (const ep of index) {
    const hay = norm([ep.head, ...(ep.points ?? [])].join(''));
    for (const term of allTerms) {
      if (hay.includes(term)) bump(ep.id, 2, true, `摘要/要点含「${term}」(+2)`);
    }
  }

  const rows = index.filter((ep) => {
    if (session && ep.sid !== session) return false;
    if (day && dayKey(ep.startTs) !== day) return false;
    if (voice && !hasVoice(ep, voice)) return false;
    if (allTerms.length === 0) return true;
    return info.has(ep.id);
  });

  if (rows.length === 0) {
    // 索引里零命中，不等于线上没有——下去翻原话再说。
    if (allTerms.length === 0) return [];
    return rawEpisodes(index, sessions, allTerms, limit, { session, day, voice, cwd, env });
  }
  if (allTerms.length === 0) {
    // 只给日期（没给线索）时，要的是「这一天按时间排开的全貌」，
    // 不是「最重的五段」——第一版就按重量排，结果 11-04 晚上那几段被挤掉了。
    return [...rows]
      .sort((a, b) => a.startTs - b.startTs)
      .map((ep) => ({ ...ep, when: fmtTime(ep.startTs), day: dayKey(ep.startTs), score: 0, why: ['按日期列出（未给线索）'] }));
  }
  const rankScore = new Map();
  const boostMap = new Map();
  for (const ep of rows) {
    const base = info.get(ep.id)?.score ?? 0;
    let boost = 1;
    try { boost = rehearse.boostOf(cwd, ep, env); } catch { /* 忽略 */ }
    boostMap.set(ep.id, boost);
    rankScore.set(ep.id, base * boost);
  }
  rows.sort((a, b) => {
    const sa = rankScore.get(a.id) ?? 0;
    const sb = rankScore.get(b.id) ?? 0;
    return sb - sa || b.weight - a.weight || b.startTs - a.startTs;
  });
  const shortlisted = applyScoreCliff(rows, (ep) => rankScore.get(ep.id) ?? 0).slice(0, limit);
  const sessionById = new Map(sessions.map((s) => [s.sid, s]));
  const picked = shortlisted.map((ep) => {
    const s = sessionById.get(ep.sid);
    let anchor = null;
    let pointerWarning = '';
    if (s) {
      anchor = locateAnchor(msgsOf(s), ep, allTerms);
    } else {
      pointerWarning = '找不到会话原文，这个指针可能失效了';
    }
    const baseScore = info.get(ep.id)?.score ?? 0;
    const boost = boostMap.get(ep.id) ?? 1;
    const why = [...(info.get(ep.id)?.reasons ?? [])];
    if (boost >= 1.05) why.push(`反馈加成×${boost.toFixed(2)}`);
    else if (boost <= 0.95) why.push(`反馈降权×${boost.toFixed(2)}`);
    return {
      ...ep,
      when: fmtTime(ep.startTs),
      day: dayKey(ep.startTs),
      score: rankScore.get(ep.id) ?? baseScore,
      baseScore,
      match: strong.has(ep.id) ? 'strong' : 'weak',
      why,
      anchor,
      pointerWarning,
      // 带两句原话：分清「我写的摘要」和「他真说过的话」。
      // 取不到就空着——绝不拿摘要冒充原话。
      rawLines: originalLines(ep, sessions),
    };
  });

  // 只有「沾边」、一条真命中都没有时，不能就这样交差：
  // 弱命中会把「没找到」伪装成「找到了」（实测搜「做噩梦」，索引里零行，
  // 它却递了一条 10-31 的画画插件记录上来）。所以再下原话里捞一遍，
  // 捞到的算硬命中排前面，剩下的弱命中标着弱一起递，让我一眼看得出哪条靠不住。
  if (!picked.some((ep) => ep.match === 'strong')) {
    const raw = rawEpisodes(index, sessions, allTerms, limit, { session, day, voice, cwd, env })
      .map((ep) => ({ ...ep, match: 'strong' }));
    const seen = new Set(raw.map((ep) => ep.id));
    const merged = [...raw, ...picked.filter((ep) => !seen.has(ep.id))].slice(0, limit);
    return applyScoreCliff(merged, (ep) => ep.score ?? 0);
  }
  return applyScoreCliff(picked, (ep) => ep.score ?? 0);
}

/**
 * 逐字取证。
 * @returns {{query:string, hits:Array, note:string}}
 */
export function traceSentence({ cwd, query, limit = 10 }, env) {
  const target = norm(query);
  if (!target) return { query, hits: [], note: '空查询' };
  const hits = [];
  for (const s of sessionsFor(cwd, env)) {
    for (const msg of readSessionMessages(s)) {
      if (isMessageForgotten({ sid: s.sid, seq: msg.seq, ws: s.ws }, env)) continue;
      if (!norm(msg.text).includes(target)) continue;
      hits.push({
        sid: s.sid,
        seq: msg.seq,
        when: fmtTime(msg.time),
        // 归属只能来自这里：user / assistant / tool
        who: msg.role === 'user' ? '他说的' : msg.role === 'assistant' ? '我说的' : '工具输出',
        text: msg.text.replace(/\s+/g, ' ').slice(0, 160),
      });
      if (hits.length >= limit) break;
    }
    if (hits.length >= limit) break;
  }
  return {
    query,
    hits,
    note: hits.length === 0
      ? '这条线上一个字都没有。别拿「很像的一段」当证据。'
      : `逐字命中 ${hits.length} 处（去掉空白标点后精确包含）。`,
  };
}

/** 把短的 sid 前缀补成完整 sid：唯一就自动补，多个就列出来让人挑。 */
function resolveSid(cwd, sid, env) {
  const raw = String(sid ?? '').trim();
  if (!raw) return { error: '没给 sid' };
  const list = sessionsFor(cwd, env);
  const exact = list.find((s) => s.sid === raw);
  if (exact) return { session: exact };
  const key = raw.replace(/^session-/, '');
  const byPrefix = list.filter((s) => s.sid.startsWith(raw) || s.sid.replace(/^session-/, '').startsWith(key));
  if (byPrefix.length === 1) return { session: byPrefix[0] };
  if (byPrefix.length > 1) {
    return {
      error: `「${raw}」能对上 ${byPrefix.length} 个会话，挑一个完整的 sid 再来：\n`
        + byPrefix.map((s) => `- ${s.sid}`).join('\n'),
    };
  }
  return { error: `找不到会话 ${raw}` };
}

/**
 * 顺着指针回读原话，并当场核对原文。
 *
 * 0.10.0：
 *   - 区间空了 / 指定 seq 找不到 → 明确报「指针失效」，不再假装读到空内容；
 *   - 读回字数与索引对不上 → 带 warnings（可能被压缩或改写）；
 *   - quote：按去空白标点后的字面定位并标出字符区间，找不到就明确说校验失败。
 */
export function readOriginal({ cwd, sid, from, to, limit = 60, seq, quote }, env) {
  const got = resolveSid(cwd, sid, env);
  if (got.error) return { ok: false, reason: got.error, msgs: [], pointerBroken: true };
  const session = got.session;
  const rawFull = readSessionMessages(session).filter((m) => m.seq >= from && m.seq <= to);
  if (!rawFull.length) {
    return {
      ok: false,
      reason: `指针失效：seq ${from}-${to} 这个区间里读不到原话——日志可能已被压缩、改写或迁移。`,
      msgs: [],
      pointerBroken: true,
    };
  }
  const full = rawFull.filter((m) => !isMessageForgotten({ sid: session.sid, seq: m.seq, ws: session.ws }, env));
  if (!full.length) {
    return {
      ok: false,
      reason: '这段已经被遗忘墓碑盖住，不能顺着指针读回来（原文日志本身没有被插件删除）。',
      msgs: [],
      pointerBroken: false,
      forgotten: true,
    };
  }
  const warnings = [];
  const backChars = full.reduce((n, m) => n + String(m.text ?? '').length, 0);
  try {
    if (cwd) {
      const idx = loadIndex(cwd, env);
      const exact = idx.find((e) => e.sid === session.sid && e.from === from && e.to === to);
      const ep = exact || idx.find((e) => e.sid === session.sid && e.from <= from && e.to >= to);
      if (ep?.chars) {
        const ratio = backChars / ep.chars;
        if (ratio <= 0.7 || ratio >= 1.6) {
          warnings.push(`原文长度对不上索引：索引 ${ep.chars} 字，读回 ${backChars} 字（可能被压缩或改写）`);
        }
      }
    }
  } catch { /* 核对不上也不挡读原文 */ }

  let picked = full;
  if (seq !== undefined && seq !== null && String(seq).trim() !== '') {
    const want = Number(seq);
    const rawPicked = rawFull.filter((m) => m.seq === want);
    if (!rawPicked.length) {
      return {
        ok: false,
        reason: `指针失效：seq ${seq} 不在 ${from}-${to} 这段里（日志可能被压缩或改写）。`,
        msgs: [],
        pointerBroken: true,
      };
    }
    picked = full.filter((m) => m.seq === want);
    if (!picked.length) {
      return {
        ok: false,
        reason: '这条原话已经被遗忘墓碑盖住，不能顺着指针读回来（原文日志本身没有被插件删除）。',
        msgs: [],
        pointerBroken: false,
        forgotten: true,
      };
    }
  }

  let quoteFound = null;
  const msgs = picked.slice(0, limit).map((m) => {
    const o = { seq: m.seq, when: fmtTime(m.time), who: whoOf(m.role), role: m.role, text: m.text };
    if (quote) {
      const h = findHighlight(m.text, quote);
      if (h) {
        quoteFound = true;
        o.matchStart = h.start;
        o.matchEnd = h.end;
        o.quoteExact = h.exact;
        o.highlighted = `${m.text.slice(0, h.start)}【${m.text.slice(h.start, h.end)}】${m.text.slice(h.end)}`;
      }
    }
    return o;
  });
  if (quote && !quoteFound) {
    warnings.push(`原文校验失败：在当前原文里找不到「${quote}」——这句话可能已被改写或压缩掉`);
  }
  return {
    ok: true,
    msgs,
    warnings,
    quoteFound: quote ? Boolean(quoteFound) : undefined,
    verified: warnings.length === 0,
  };
}

/** 读特意记的那本。0.12.0 起合并全局层，并支持按 scope 只看某一层。 */
export function listManual({ cwd, query, key, knownBy, scope }, env) {
  let rows = loadManual(cwd, env);
  if (scope === 'global' || scope === 'workspace') rows = rows.filter((r) => r.scope === scope);
  if (knownBy) {
    const who = String(knownBy).trim();
    // 没标 knownBy 的是公共条目；标了的只在对应角色/知情者里才算。
    rows = rows.filter((r) => !Array.isArray(r.knownBy) || !r.knownBy.length || r.knownBy.includes(who));
  }
  if (key) return rows.filter((r) => r.key === key || r.id === key);
  if (!query) return rows;
  const q = norm(query);
  return rows.filter((r) => norm(r.id).includes(q) || norm(r.key).includes(q) || norm(r.text).includes(q));
}

export { dayKey, fmtTime, norm };

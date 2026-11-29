#!/usr/bin/env node
/**
 * bin/scan.mjs — 重建索引（离线跑，不需要 DSH）。
 *
 *   node bin/scan.mjs [--cwd <工作区>] [--verbose]
 *
 * 做完会打印：几个会话、多少条真人消息、切出多少片段、最重的三段是什么。
 * 「最重的三段」是为了当场看一眼切得对不对——比等 Recall 时才发现的强。
 *
 * 跑完还会做一次自检，专门查「静默失败」——这是 2026-11-29 的教训：
 * 索引建了十几天，里面一条我说的都没有，因为 logs.js 读错了字段，
 * 而一句 `if (!text) continue` 把它变成了「这段没内容」，不报错、不警告。
 * **沉默的失败必须留证据**，所以这里：
 *   1. 读不出来的消息要计数上报（emptyUser / emptyAssistant / emptyTool）；
 *   2. 整库「我说的」为 0 而「他说的」有 → 红字警告（几乎一定是读错了）；
 *   3. 一段都没有 → 报错退出，不许安静地写出一个空索引。
 */

import process from 'node:process';
import { listSessions, readSessionMessages } from '../src/logs.js';
import { segmentSession } from '../src/segment.js';
import { saveIndex, saveState, loadState } from '../src/store.js';

function parseArgs(argv) {
  const args = { cwd: process.cwd(), verbose: false };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--cwd') args.cwd = argv[++i];
    else if (a === '--verbose' || a === '-v') args.verbose = true;
  }
  return args;
}

const args = parseArgs(process.argv);
const sessions = listSessions(args.cwd);
if (sessions.length === 0) {
  console.log(`没有找到会话日志：${args.cwd}`);
  process.exit(0);
}

const state = loadState(args.cwd);
let nextId = (state.nextId ?? 1);
const all = [];
const summary = [];
const empty = { user: 0, assistant: 0, tool: 0, injected: 0, emptyUser: 0, emptyAssistant: 0, emptyTool: 0 };
let skippedSessions = 0;

for (const s of sessions) {
  const stats = { user: 0, assistant: 0, tool: 0, injected: 0, emptyUser: 0, emptyAssistant: 0, emptyTool: 0 };
  const msgs = readSessionMessages(s, stats);
  for (const k of Object.keys(empty)) empty[k] += stats[k] ?? 0;
  if (msgs.length === 0) {
    // 不许静默跳过：读不出内容可能是这次真没有，也可能是读错了。
    skippedSessions += 1;
    console.log(`  [空会话] ${s.sid.slice(0, 24)}  读不出任何消息（记录里 user ${stats.user} / assistant ${stats.assistant} / tool ${stats.tool}）`);
    continue;
  }
  const episodes = segmentSession({ sid: s.sid, msgs });
  for (const ep of episodes) {
    all.push({ id: nextId, ...ep });
    nextId += 1;
  }
  summary.push({ sid: s.sid, messages: msgs.length, episodes: episodes.length });
  state.sessions[s.sid] = { messages: msgs.length, episodes: episodes.length, scannedAt: Date.now() };
}

if (all.length === 0) {
  console.error(`[错误] 一个片段都没切出来：${args.cwd}`);
  console.error('没有覆盖任何文件（宁可空手回去，也不拿空索引盖掉旧的）。');
  process.exit(1);
}

all.sort((a, b) => a.startTs - b.startTs);
// 重建后重新编号，保证 id 连续（指针是 sid+seq，不靠 id，所以重排安全）
all.forEach((ep, i) => { ep.id = i + 1; });
const saved = saveIndex(args.cwd, all);

state.nextId = all.length + 1;
state.builtAt = Date.now();
state.counts = { sessions: sessions.length, episodes: all.length, messages: summary.reduce((n, s) => n + s.messages, 0) };
saveState(args.cwd, state);

console.log(`工作区：${args.cwd}`);
for (const s of summary) console.log(`  ${s.sid.slice(0, 24)}  消息 ${s.messages} → 片段 ${s.episodes}`);
console.log(`合计：${state.counts.sessions} 个会话 / ${state.counts.messages} 条真人消息 / ${all.length} 个片段`);
console.log(`备份：${saved.backup ?? '（第一份索引，没有旧文件可备份）'}`);

const top = [...all].sort((a, b) => b.weight - a.weight).slice(0, 3);
console.log('--- 最重的三段 ---');
for (const ep of top) {
  const when = new Date(ep.startTs).toISOString().slice(0, 16).replace('T', ' ');
  console.log(`#${ep.id} ${when} w=${ep.weight} ${ep.head}`);
}

// ---- 自检 ----
const sumHe = all.reduce((n, ep) => n + (ep.voices?.he ?? 0), 0);
const sumMe = all.reduce((n, ep) => n + (ep.voices?.me ?? 0), 0);
const sumTool = all.reduce((n, ep) => n + (ep.voices?.tool ?? 0), 0);
console.log('--- 自检 ---');
console.log(`说话：他 ${sumHe} / 我 ${sumMe} / 工具 ${sumTool}　（注入物已排除 ${empty.injected} 条）`);

let trouble = false;
if (sumHe > 0 && sumMe === 0) {
  console.error('[警告] 整库「我说的」是 0——几乎一定是读助手消息时字段读错了，不是我真的没说话。');
  console.error('       先查 src/logs.js 的 textOf()：assistant/message 的内容在 data.message.content，不在 data.content。');
  trouble = true;
}
// 读不出正文的三种情况要分开报：有思考没开口是正常，字段读错才是灾难。
// （2026-11-29 的教训：第一版把两者一起报，3653 条红字里 3653 条都是正常的，
//  真出事那天就淹在噪音里没人看。）
const reasonOnly = empty.reasonOnly ?? 0;
const noContent = empty.noContent ?? 0;
const emptyText = empty.emptyText ?? 0;

if (reasonOnly > 0) {
  console.log(`　其中 ${reasonOnly} 条是我只思考、没开口——正常，不算读不出来。`);
}
if (empty.emptyUser > 0) {
  console.error(`[警告] ${empty.emptyUser} 条他的话读不出正文。他的话不会只有思考块，这一定是读错了。`);
  trouble = true;
}
if (noContent > 0) {
  console.error(`[警告] ${noContent} 条消息连 content 字段都取不到——这是字段读错的样子，不是「没内容」。`);
  console.error('       先查 src/logs.js 的 textOf() / diagnoseEmpty()。');
  trouble = true;
}
if (emptyText > 0) {
  console.warn(`[提醒] ${emptyText} 条消息有 content 但没有正文块——可能出现了新块类型，也可能是真的没说话。`);
  trouble = true;
}
if (skippedSessions > 0) {
  console.warn(`[提醒] ${skippedSessions} 个会话一条都读不出来，已跳过——不是删除，是这次没读进来。`);
  trouble = true;
}

if (args.verbose) {
  console.log('--- 前 12 段 ---');
  for (const ep of all.slice(0, 12)) {
    const when = new Date(ep.startTs).toISOString().slice(0, 16).replace('T', ' ');
    console.log(`#${ep.id} ${when} seq ${ep.from}-${ep.to} w=${ep.weight} | ${ep.head} | kw=${(ep.kw || []).join(',')}`);
  }
}

if (trouble) {
  console.log('自检有告警，但索引已经写好了——先看上面那几行再决定要不要回滚。');
}

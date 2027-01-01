#!/usr/bin/env node
/**
 * bin/feedback.mjs — 记忆反馈的终端入口（0.11.0 新陈代谢）。
 *
 *   node bin/feedback.mjs <sid> <from> <to> useful|wrong|irrelevant|retain [normal|longer|longest] [--note "..."] [--cwd <工作区>]
 *   node bin/feedback.mjs status [--cwd <工作区>]
 *
 * sid 可以是完整 id，也可以是能唯一对上的前缀。
 */
import process from 'node:process';
import * as store from '../src/store.js?v=12';
import * as rehearse from '../src/rehearse.js?v=2';

function parse(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opt[a.slice(2)] = 'true';
      else { opt[a.slice(2)] = next; i += 1; }
    } else pos.push(a);
  }
  return { pos, opt };
}

const { pos, opt } = parse(process.argv.slice(2));
const cmd = pos[0] || 'status';
const cwd = opt.cwd || process.env.SEA_CWD || process.cwd();
const env = process.env;

if (cmd === 'status') {
  const all = rehearse.allGrowth(cwd, env);
  const rows = Object.entries(all);
  const sum = (k) => rows.reduce((n, [, e]) => n + (Number(e[k]) || 0), 0);
  console.log(`生长数据：${rows.length} 段（${store.seaDir(cwd, env)}\\growth.json）`);
  console.log(`有用 ${sum('useful')} · 记错 ${sum('wrong')} · 不相关 ${sum('irrelevant')} · 被搜到 ${sum('hits')} · 主动浮起 ${sum('primeShown')}`);
  const top = rows
    .filter(([, e]) => (e.useful || e.wrong || e.irrelevant))
    .sort((a, b) => (b[1].useful || 0) - (a[1].useful || 0) || (b[1].wrong || 0) - (a[1].wrong || 0))
    .slice(0, 10);
  for (const [k, e] of top) {
    console.log(`  ${k}  useful=${e.useful || 0} wrong=${e.wrong || 0} irrelevant=${e.irrelevant || 0} stability=${Number(e.stability || 1).toFixed(1)}`);
  }
  process.exit(0);
}

if (pos.length < 4) {
  console.log('用法：node bin/feedback.mjs <sid> <from> <to> useful|wrong|irrelevant|retain [normal|longer|longest] [--note "..."] [--cwd <工作区>]');
  console.log('      node bin/feedback.mjs status [--cwd <工作区>]');
  process.exit(1);
}

const [sidArg, fromArg, toArg, signal] = pos;
const from = Number(fromArg);
const to = Number(toArg);
let sid = sidArg;
try {
  const idx = store.loadIndex(cwd, env);
  const exact = idx.find((ep) => ep.sid === sidArg && ep.from === from && ep.to === to);
  if (exact) sid = exact.sid;
  else {
    const matches = [...new Set(idx
      .filter((ep) => ep.sid.startsWith(sidArg) && ep.from === from && ep.to === to)
      .map((ep) => ep.sid))];
    if (matches.length === 1) sid = matches[0];
  }
} catch { /* 索引读不到就按原 sid 记 */ }

if (signal === 'retain') {
  const r = rehearse.setRetention(cwd, { sid, from, to }, pos[4], env);
  if (!r) {
    console.error('没记上：请用 retain normal|longer|longest，并提供能对上索引的片段。');
    process.exit(1);
  }
  console.log(`想留住：${rehearse.RETENTION_LABELS[r.level]}`);
  process.exit(0);
}
const r = rehearse.feedback(cwd, { sid, from, to }, signal, opt.note || '', env);
if (!r) {
  console.error('没记上：signal 只能是 useful / wrong / irrelevant，且 from/to 要能对上片段 key。');
  process.exit(1);
}
console.log(`已记反馈：${signal}（useful=${r.useful || 0} wrong=${r.wrong || 0} irrelevant=${r.irrelevant || 0} stability=${Number(r.stability || 1).toFixed(1)}）`);
#!/usr/bin/env node
/**
 * bin/ask.mjs — 不经 DSH 直接试索拉里斯之海（给调试用）。
 *
 *   node bin/ask.mjs find  "索拉里斯之海"      # 按线索找片段
 *   node bin/ask.mjs find  --day 2026-11-06    # 找某天
 *   node bin/ask.mjs trace "我想叫索拉里斯之海"  # 逐字取证
 *   node bin/ask.mjs read  <sid> <from> <to>   # 顺着指针读原话
 *   node bin/ask.mjs manual  [线索]
 *
 * 默认工作区是当前目录，可用 --cwd 覆盖。
 */

import process from 'node:process';
import { findEpisodes, traceSentence, readOriginal, listManual } from '../src/query.js';
import { readResult } from '../src/show.js';

const argv = process.argv.slice(2);
const cmd = argv.shift();
let cwd = process.cwd();
const rest = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--cwd') { cwd = argv[++i]; continue; }
  rest.push(argv[i]);
}
const dayFlag = rest.indexOf('--day');
let day;
if (dayFlag >= 0) { day = rest[dayFlag + 1]; rest.splice(dayFlag, 2); }
const whoFlag = rest.indexOf('--who');
let who;
if (whoFlag >= 0) { who = rest[whoFlag + 1]; rest.splice(whoFlag, 2); }
const seqFlag = rest.indexOf('--seq');
let seq;
if (seqFlag >= 0) { seq = rest[seqFlag + 1]; rest.splice(seqFlag, 2); }
const quoteFlag = rest.indexOf('--quote');
let quote;
if (quoteFlag >= 0) { quote = rest[quoteFlag + 1]; rest.splice(quoteFlag, 2); }
const keyFlag = rest.indexOf('--key');
let manualKey;
if (keyFlag >= 0) { manualKey = rest[keyFlag + 1]; rest.splice(keyFlag, 2); }
const knownFlag = rest.indexOf('--knownBy');
let knownBy;
if (knownFlag >= 0) { knownBy = rest[knownFlag + 1]; rest.splice(knownFlag, 2); }

function printEpisodes(rows) {
  if (rows.length === 0) { console.log('（没找到）'); return; }
  for (const ep of rows) {
    const v = ep.voices;
    const voices = v
      ? `  说话：${[v.he ? `他 ${v.he}` : '', v.me ? `我 ${v.me}` : '', v.tool ? `工具 ${v.tool}` : ''].filter(Boolean).join(' / ')}`
      : '';
    console.log(`#${ep.id}  ${ep.when}  w=${ep.weight}${voices}  [${ep.sid.slice(0, 18)} · seq ${ep.from}-${ep.to}]${ep.match === 'weak' ? '  〔弱匹配〕' : ''}${ep.rawHit ? `  〔原话命中：${ep.matched}〕` : ''}`);
    if (ep.pointerWarning) console.log(`    ⚠ ${ep.pointerWarning}`);
    console.log(`    ${ep.head}`);
    if (ep.points?.length) console.log(`    要点：${ep.points.join(' / ')}`);
    if (ep.why?.length) console.log(`    为什么：${ep.why.slice(0, 5).join('；')}`);
    if (ep.anchor) {
      const a = ep.anchor;
      console.log(`    锚点：seq ${a.seq} ${a.who}${a.exact ? '' : '（近似）'}「${a.quote}${a.truncated ? '…' : ''}」 字符 ${a.charStart}-${a.charEnd}`);
    }
    for (const line of ep.rawLines ?? []) console.log(`    原话：${line}`);
    if (ep.kw?.length) console.log(`    关键词：${ep.kw.join(' ')}`);
  }
}

if (cmd === 'find') {
  printEpisodes(findEpisodes({ cwd, query: rest[0], day, who, limit: 8 }));
} else if (cmd === 'trace') {
  const r = traceSentence({ cwd, query: rest.join(' ') });
  console.log(r.note);
  for (const h of r.hits) console.log(`  [${h.who}] ${h.when} seq=${h.seq} ${h.text}`);
} else if (cmd === 'read') {
  const r = readOriginal({ cwd, sid: rest[0], from: Number(rest[1]), to: Number(rest[2]), seq, quote });
  console.log(readResult(r));
} else if (cmd === 'manual') {
  const rows = listManual({ cwd, query: rest[0], key: manualKey, knownBy });
  if (rows.length === 0) console.log('（空）');
  for (const r of rows) {
    const meta = [`w=${r.weight}`];
    if (r.origin && r.origin !== '他说的') meta.push(r.origin);
    if (r.external) meta.push('external');
    if (r.taint) meta.push('TAINT');
    if (r.knownBy?.length) meta.push(`knownBy=${r.knownBy.join('/')}`);
    if (r.status && r.status !== 'active') meta.push(r.status);
    if (r.kind) meta.push(r.kind + (r.due ? `:${r.due}` : r.date ? `:${r.date}` : ''));
    console.log(`[${r.id || ''}] ${r.key} ${meta.join(' ')}  ${String(r.text ?? '').slice(0, 100)}`);
  }
} else {
  console.log('用法：node bin/ask.mjs find|trace|read|manual ... [--cwd <工作区>]');
}

#!/usr/bin/env node
/**
 * bin/review.mjs — 待核对 / 取代 的终端入口。
 *
 *   node bin/review.mjs list [--cwd <工作区>]
 *   node bin/review.mjs confirm <key> [--cwd <工作区>]
 *   node bin/review.mjs reject  <key> [--why "..."] [--cwd <工作区>]
 *   node bin/review.mjs supersede <oldKey> <newKey> [--why "..."] [--cwd <工作区>]
 */

import process from 'node:process';
import { reviewList, confirmPending, rejectPending, supersedeManual } from '../src/review.js';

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
const cmd = pos[0] || 'list';
const cwd = opt.cwd || process.env.SEA_CWD || process.cwd();
const env = process.env;

function fmt(t) {
  return new Date(t).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

if (cmd === 'list') {
  const r = reviewList({ cwd, env });
  console.log(`册子：${r.file}`);
  console.log(`active ${r.active.length} · 待核对 ${r.pending.length} · 已被取代 ${r.superseded.length} · 已拒绝 ${r.rejected.length}`);
  if (r.pending.length) {
    console.log('\n【待核对】');
    for (const row of r.pending) {
      console.log(`  ◆ ${row.key}  (${fmt(row.at)})`);
      console.log(`     新：${String(row.text ?? '').replace(/\s+/g, ' ').slice(0, 140)}`);
      console.log(`     与这些旧条相近：${(row.conflictWith ?? []).join('；')}`);
      console.log(`     确认：node bin/review.mjs confirm "${row.key}" --cwd "${cwd}"`);
      console.log(`     拒绝：node bin/review.mjs reject  "${row.key}" --why "旧说法对" --cwd "${cwd}"`);
    }
  }
  if (r.superseded.length) {
    console.log('\n【已被取代】（仍保留原文）');
    for (const row of r.superseded) console.log(`  · ${row.key} → 被「${row.supersededByKey}」取代（${fmt(row.supersededAt ?? row.at)}）`);
  }
  if (r.rejected.length) {
    console.log('\n【已拒绝】');
    for (const row of r.rejected) console.log(`  · ${row.key}：${row.rejectedReason || '未通过核对'}`);
  }
} else if (cmd === 'confirm') {
  const r = confirmPending({ cwd, key: pos[1], env });
  console.log(r.ok ? `已确认「${r.key}」；旧条 ${r.superseded.join('；') || '（无）'} 已标为被它取代。` : r.error);
  process.exit(r.ok ? 0 : 1);
} else if (cmd === 'reject') {
  const r = rejectPending({ cwd, key: pos[1], reason: opt.why, env });
  console.log(r.ok ? `已拒绝「${r.key}」，原文保留在册子里，不进每轮。` : r.error);
  process.exit(r.ok ? 0 : 1);
} else if (cmd === 'supersede') {
  const r = supersedeManual({ cwd, oldKey: pos[1], newKey: pos[2], reason: opt.why, env });
  console.log(r.ok ? `「${r.newKey}」已取代「${r.oldKey}」；旧条保留但不再进每轮。` : r.error);
  process.exit(r.ok ? 0 : 1);
} else {
  console.log('用法：node bin/review.mjs list|confirm|reject|supersede ... [--cwd <工作区>]');
  process.exit(1);
}
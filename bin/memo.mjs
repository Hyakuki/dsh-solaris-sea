#!/usr/bin/env node
// memo.mjs：把此刻每轮注入的那份「我记下的」原样打出来——字数是预算的真账。
//
// 为什么要它：注入是每轮都付的固定成本，可它一直在后台组装，平时没人看它长什么样。
// 涨到多少、哪层占了多少、有没有被挤掉，都得能当场问一句。
// 超了提醒线就 exit(2)，不做静默截断（0.4.0 那条纪律：超了要说，别悄悄吞）。
//
//   node bin/memo.mjs                 # 当前工作目录
//   node bin/memo.mjs --cwd <路径>    # 指定工作区
//   node bin/memo.mjs --budget 6000   # 试一下把预算放宽会多摆几条

import { memoText } from '../src/memo.js';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const k = String(process.argv[i] || '').replace(/^--/, '');
  if (!k) continue;
  args[k] = process.argv[i + 1];
}

const cwd = args.cwd || process.cwd();
const budget = args.budget ? Number(args.budget) : undefined;

const text = memoText({ cwd, ...(Number.isFinite(budget) ? { budget } : {}) });
if (!text) {
  console.error(`没有可注入的记忆（cwd=${cwd}）`);
  process.exit(1);
}

const lines = text.split('\n');
const items = lines.filter((l) => l.startsWith('· ')).length;
const notes = lines.filter((l) => l.startsWith('（')).join(' / ');

console.log(text);
console.log('');
console.log(`—— ${items} 条 · ${text.length} 字（预算 ${budget ?? 4900}）`);
if (notes) console.log(`   备注：${notes}`);

if (text.includes('过了') && text.includes('提醒线')) {
  console.error('[超线] 有层过了提醒线：要么精简，要么挪层——别让它这么涨下去。');
  process.exit(2);
}

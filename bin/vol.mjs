#!/usr/bin/env node
// 卷 —— 记忆的抽屉。命令行入口。
//
// 解析在 src/vol.js（插件工具 sea_vol 也走那一份，别在这儿另写一遍）。
//
// 数据：<数据目录>/卷/<卷名>.md，一卷一个文件。
// 格式约定（写卷时照着写）：
//
//   # 卷名
//
//   收的是：一句话……
//   翻它是为了：一句话……
//
//   ## 条目名
//   一句说明（可选）
//   - 要点
//   - 要点
//
// 条目 = 二级标题；要点 = 标题下的 - 行。
// 没有二级标题的卷也认：顶层 - 行当条目（老格式兼容）。
//
// 用法：
//   node bin/vol.mjs list                 列出所有卷（卷名 + 目录 + 「收的是」）
//   node bin/vol.mjs show 菜谱            打一卷全文
//   node bin/vol.mjs find 手擀面          跨卷搜条目（先匹配条目名，再匹配要点）
//   node bin/vol.mjs add 菜谱 "xxx"       往卷尾追加一行（自己写 - 或 ## 开头）
//   都可加 --cwd <工作区>

import fs from 'node:fs';
import { resolveVolDir, listVols, showVol, findInVols, addToVol } from '../src/vol.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { args[key] = next; i += 1; } else { args[key] = true; }
    } else {
      args._.push(a);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
const dir = resolveVolDir({ cwd: args.cwd });

if (!dir || !fs.existsSync(dir)) {
  console.error(`没有卷：${dir ?? '（找不到带记忆的工作区）'}`);
  console.error('要建一卷，就在这个目录里写一个 <卷名>.md。');
  process.exit(1);
}

if (!cmd || cmd === 'list') {
  const vols = listVols(dir);
  if (vols.length === 0) {
    console.error(`没有卷：${dir}`);
    process.exit(1);
  }
  console.log(`书架 · ${vols.length} 卷　（${dir}）`);
  for (const v of vols) {
    console.log('');
    console.log(`【${v.title}】${v.count} 条`);
    const shown = v.names.slice(0, 12).join('、');
    console.log(`  ${shown}${v.names.length > 12 ? ` …等 ${v.names.length} 条` : ''}`);
    if (v.about) console.log(`  收的是：${v.about}`);
    if (v.why) console.log(`  翻它是为了：${v.why}`);
  }
  console.log('');
  console.log('抽一卷：node bin/vol.mjs show <卷名>');
  process.exit(0);
}

if (cmd === 'show') {
  const want = args._[1];
  if (!want) {
    console.error('要抽哪一卷？ node bin/vol.mjs show <卷名>');
    process.exit(1);
  }
  const hit = showVol(dir, want);
  if (!hit) {
    console.error(`没有这一卷：${want}　现有：${listVols(dir).map((v) => v.title).join(' / ')}`);
    process.exit(1);
  }
  process.stdout.write(hit.text.endsWith('\n') ? hit.text : `${hit.text}\n`);
  process.exit(0);
}

if (cmd === 'find') {
  const term = args._[1];
  if (!term) {
    console.error('要找什么？ node bin/vol.mjs find <词>');
    process.exit(1);
  }
  const rows = findInVols(dir, term);
  if (rows.length === 0) {
    console.log(`卷里没有「${term}」——那就在原话里找：node bin/ask.mjs find "${term}"`);
    process.exit(0);
  }
  for (const r of rows) {
    console.log(`【${r.vol}】${r.name}${r.hitName ? '' : '（要点里提到）'}`);
    for (const p of r.points.slice(0, 3)) console.log(`    - ${p}`);
  }
  console.log(`—— ${rows.length} 条`);
  process.exit(0);
}

if (cmd === 'add') {
  const want = args._[1];
  const body = args._[2];
  if (!want || !body) {
    console.error('用法：node bin/vol.mjs add <卷名> "<一行，自己写 - 或 ## 开头>"');
    process.exit(1);
  }
  try {
    const r = addToVol(dir, want, body);
    console.log(`已追加到【${r.file.replace(/\.md$/, '')}】：${r.line}`);
    process.exit(0);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

console.error(`不认识的命令：${cmd}　（list / show / find / add）`);
process.exit(1);

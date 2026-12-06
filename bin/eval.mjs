#!/usr/bin/env node
/**
 * 索拉里斯之海 · 本地评测题（2026-12-06）
 *
 * 为什么要有这个：
 * 平时验记忆只用「能不能搜到」——那是插件的能力，不是记忆本身。
 * 真正该问的是：**提一个该记得住的东西，第一屏是不是就翻到了那件事**。
 * 题面放在本地忽略文件 eval-cases.local.json（[{ q, want, tag }]），不写进公开仓库。
 *
 * 判法：跑 findEpisodes，取前 3 段，只要有一段摘要里出现 want 里的任一个词就算命中。
 * 为什么是前 3 而不是第 1：一次看三到六段，翻到其中一段就够了；
 * 为什么不用「有没有出现」：索引里几乎总能出现，那样等于没考。
 *
 * 用法：
 *   node bin/eval.mjs                # 跑全部
 *   node bin/eval.mjs --cases my.json
 *   node bin/eval.mjs --all          # 每题把前 3 段摘要都打出来
 *   node bin/eval.mjs --tag 规矩      # 只跑某一类
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findEpisodes } from '../src/query.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
};
const casesFile = argOf('cases') || path.join(HERE, '..', 'eval-cases.local.json');
let localCfg = [];
try {
  localCfg = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
} catch {
  console.error(`（没有读到题面文件 ${path.basename(casesFile)}；可以先建一个本地 eval-cases.local.json 或带 --cases 指定。）`);
}
const CASES = Array.isArray(localCfg) ? localCfg : (localCfg.cases || []);
const cwd = process.env.SEA_EVAL_CWD || (localCfg && !Array.isArray(localCfg) && localCfg.cwd) || process.cwd();

const showAll = argv.includes('--all');
const onlyTag = argOf('tag');

if (!CASES.length) {
  console.log('没有可跑的评测题（题面文件为空或不存在）。');
  process.exit(0);
}

const cases = onlyTag ? CASES.filter((c) => c.tag === onlyTag) : CASES;

let hit = 0;
const misses = [];

for (const c of cases) {
  let rows = [];
  try {
    rows = findEpisodes({ cwd, query: c.q, limit: 6 }) || [];
  } catch (e) {
    console.log(`✗ ${c.q} → 检索炸了：${e.message}`);
    misses.push(c);
    continue;
  }
  const top = rows.slice(0, 3);
  const ok = top.some((r) => {
    const hay = [r.head, ...(r.points ?? [])].join('');
    return c.want.some((w) => hay.includes(w));
  });
  const first = top[0];
  const where = first ? `${first.day ?? '?'} ${String(first.head ?? '').slice(0, 42)}` : '（零命中）';
  if (ok) {
    hit += 1;
    console.log(`✓ ${c.q} → ${where}`);
  } else {
    misses.push(c);
    console.log(`✗ ${c.q} → ${where}`);
    if (showAll) {
      for (const r of top) console.log(`      · ${r.day ?? '?'} ${String(r.head ?? '').slice(0, 60)}`);
    }
  }
}

const n = cases.length;
const pct = n ? Math.round((hit / n) * 1000) / 10 : 0;
console.log(`\n命中 ${hit} / ${n}（${pct}%）${onlyTag ? ` · 只跑「${onlyTag}」` : ''}`);
if (misses.length) {
  console.log('没翻到的：' + misses.map((m) => m.q).join('；'));
  console.log('（没翻到不一定是记忆丢了——可能是题面太宽，或这条当时就没记。逐条看过再说。）');
}

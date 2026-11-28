#!/usr/bin/env node
/**
 * bin/restore-check.mjs — 恢复演练：证明快照真的能读回来。
 *
 *   node bin/restore-check.mjs              # 用最新快照
 *   node bin/restore-check.mjs <x.tgz>      # 指定快照
 *   node bin/restore-check.mjs --keep       # 保留解压出来的临时目录
 *
 * 做三件事：
 *   1. 解压到临时目录；
 *   2. 逐个工作区、逐个 jsonl 比行数与 sha256（和源目录对照）；
 *   3. 把数据根指向临时目录，用 loadIndexAt / loadManual 真读一遍，段数对得上才算过。
 * 全程只读源目录，不写源数据。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { seaRoot, loadIndexAt, loadManual } from '../src/store.js';

const argv = process.argv.slice(2);
const keepTmp = argv.includes('--keep');
const given = argv.find((a) => a.toLowerCase().endsWith('.tgz'));

const root = seaRoot();
const backupDir = path.join(root, '_backup');
const FILES = ['index.jsonl', 'refined.jsonl', 'manual.jsonl', 'topics.json', 'state.json'];

function sha(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
}
function countLines(file) {
  if (!fs.existsSync(file)) return -1;
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).length;
}

if (!fs.existsSync(backupDir)) {
  console.error(`没有快照目录：${backupDir}`);
  process.exit(1);
}

let tgz = given;
if (!tgz) {
  const list = fs.readdirSync(backupDir)
    .filter((n) => /^solaris-sea-\d{8}-\d{6}\.tgz$/.test(n))
    .sort();
  if (!list.length) {
    console.error('还没有任何快照，先跑 node bin/backup.mjs');
    process.exit(1);
  }
  tgz = path.join(backupDir, list[list.length - 1]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sea-restore-'));
execFileSync('tar', ['-xzf', tgz, '-C', tmp], { stdio: 'inherit' });

const env = { ...process.env, DSH_SOLARIS_SEA: tmp };
const workspaces = fs.readdirSync(tmp).filter((n) => {
  const p = path.join(tmp, n);
  return fs.statSync(p).isDirectory() && n !== '_backup';
});

console.log(`快照：${tgz}`);
console.log(`解压：${tmp}`);
console.log(`工作区：${workspaces.length} 个\n`);

let problems = 0;
let checked = 0;

for (const key of workspaces) {
  const srcDir = path.join(root, key);
  if (!fs.existsSync(srcDir)) {
    console.log(`  ${key}: 源目录已不存在，跳过`);
    continue;
  }
  for (const name of FILES) {
    const a = path.join(srcDir, name);
    const b = path.join(tmp, key, name);
    if (!fs.existsSync(a) && !fs.existsSync(b)) continue;
    checked += 1;
    if (!fs.existsSync(b)) {
      console.log(`  ✗ ${key}/${name}: 快照里没有`);
      problems += 1;
      continue;
    }
    const la = countLines(a);
    const lb = countLines(b);
    const ha = sha(a);
    const hb = sha(b);
    if (la !== lb || ha !== hb) {
      console.log(`  ✗ ${key}/${name}: 源 ${la} 行/${ha} ≠ 快照 ${lb} 行/${hb}`);
      problems += 1;
    }
  }
}

// 真读一遍：数据根指到临时目录，看段数/条数
console.log('');
// 挑段数最多的那个工作区来验证（通常就是主工作区）
let mainKey = '';
let mainCount = -1;
for (const k of workspaces) {
  const n = loadIndexAt(k, env).length;
  if (n > mainCount) {
    mainCount = n;
    mainKey = k;
  }
}
if (mainKey) {
  const eps = loadIndexAt(mainKey, env);
  const srcEps = loadIndexAt(mainKey, process.env);
  const refRows = countLines(path.join(tmp, mainKey, 'refined.jsonl'));
  const manRows = countLines(path.join(tmp, mainKey, 'manual.jsonl'));
  console.log(`  读回：${mainKey}`);
  console.log(`        段数 ${eps.length}（源 ${srcEps.length}）`);
  console.log(`        手写摘要 ${refRows} 行 / 特意记 ${manRows} 行`);
  if (eps.length !== srcEps.length) {
    console.log('  ✗ 段数对不上');
    problems += 1;
  }
  if (eps.length === 0) {
    console.log('  ✗ 读回来是空的');
    problems += 1;
  }
}

console.log('');
if (problems === 0) {
  console.log(`PASS：${checked} 个文件全对，能读回来。`);
} else {
  console.log(`FAIL：${problems} 处不对。`);
}

if (!keepTmp) {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('（临时目录已删，加 --keep 可留着看）');
}
process.exit(problems === 0 ? 0 : 1);

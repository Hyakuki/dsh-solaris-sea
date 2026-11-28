#!/usr/bin/env node
/**
 * bin/backup.mjs — 给索拉里斯之海打一份快照。
 *
 *   node bin/backup.mjs            # 打一份，保留最近 15 份
 *   node bin/backup.mjs --keep 30  # 改保留份数
 *
 * 产物：~/.dsh/solaris-sea/_backup/solaris-sea-YYYYMMDD-HHMMSS.tgz
 * 只打包数据，不打包 _backup 自己（否则越滚越大）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { seaRoot } from '../src/store.js';

const argv = process.argv.slice(2);
const keepFlag = argv.indexOf('--keep');
const KEEP = keepFlag >= 0 ? Number(argv[keepFlag + 1]) || 15 : 15;

const root = seaRoot();
if (!fs.existsSync(root)) {
  console.error(`没有数据目录：${root}`);
  process.exit(1);
}

const backupDir = path.join(root, '_backup');
fs.mkdirSync(backupDir, { recursive: true });

const d = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
const out = path.join(backupDir, `solaris-sea-${stamp}.tgz`);

// bsdtar（Windows 10+ 自带）支持 -C 与 --exclude。
execFileSync('tar', ['-czf', out, '--exclude=_backup', '-C', root, '.'], { stdio: 'inherit' });

const size = fs.statSync(out).size;
const files = fs.readdirSync(backupDir)
  .filter((n) => /^solaris-sea-\d{8}-\d{6}\.tgz$/.test(n))
  .sort();
let removed = 0;
while (files.length > KEEP) {
  fs.unlinkSync(path.join(backupDir, files.shift()));
  removed += 1;
}

console.log(`快照：${out}`);
console.log(`大小：${(size / 1024 / 1024).toFixed(2)} MB`);
console.log(`保留：${files.length} 份${removed ? `（删掉最旧 ${removed} 份）` : ''}`);

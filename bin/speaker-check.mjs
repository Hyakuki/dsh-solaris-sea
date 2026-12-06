#!/usr/bin/env node
// 说话人核对 · 批量扫已经写好的 head
//
// 用法：
//   node bin/speaker-check.mjs                # 全区扫
//   node bin/speaker-check.mjs --day 2026-12-06
//   node bin/speaker-check.mjs --limit 100
//
// 只列出来，不改任何东西。

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { readOriginal } from '../src/query.js';
import { speakerFlags } from '../src/speaker.js';

const argv = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

const home = process.env.DSH_HOME || join(os.homedir(), '.dsh');
const cwd = opt('cwd', process.cwd());
const workspaceKey = cwd.replace(/:/g, '').replace(/[\\/]/g, '-');
const dir = join(home, 'solaris-sea', workspaceKey);
const indexPath = join(dir, 'index.jsonl');

if (!existsSync(indexPath)) {
  console.error(`没找到索引：${indexPath}`);
  process.exit(1);
}

const day = opt('day');
const limit = Number(opt('limit', '0')) || 0;

const rows = readFileSync(indexPath, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  })
  .filter((r) => r && r.head && String(r.head).trim());

const dayKey = (r) => {
  const ts = r.startTs || (r.from ? null : null);
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

let list = rows;
if (day) list = list.filter((r) => dayKey(r) === day);
if (limit) list = list.slice(-limit);

const hit = [];
let checked = 0;
let unreadable = 0;

for (const r of list) {
  const res = readOriginal({ cwd, sid: r.sid, from: r.from, to: r.to, limit: 400 }, process.env);
  if (!res || !res.ok || !res.msgs || !res.msgs.length) {
    unreadable += 1;
    continue;
  }
  checked += 1;
  const flags = speakerFlags(r.head, res.msgs, { cat: r.cat || '' });
  if (flags && flags.length) {
    hit.push({ id: r.id, sid: r.sid, from: r.from, to: r.to, when: dayKey(r), head: r.head, cat: r.cat || '', flags });
  }
}

const byKind = {};
const byCat = {};
for (const h of hit) {
  for (const f of h.flags) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
  byCat[h.cat || '(无)'] = (byCat[h.cat || '(无)'] || 0) + 1;
}

const totalFlags = hit.reduce((n, h) => n + h.flags.length, 0);

console.log(`扫了 ${list.length} 段（读到原话 ${checked} 段，读不到 ${unreadable} 段）`);
console.log(`挑出 ${totalFlags} 处可疑，落在 ${hit.length} 段里`);
if (totalFlags) {
  console.log('按类型：' + Object.entries(byKind).map(([k, v]) => `${k}=${v}`).join('  '));
  console.log('按分类：' + Object.entries(byCat).map(([k, v]) => `${k}=${v}`).join('  '));
  console.log('');
  for (const h of hit.slice(0, 40)) {
    console.log(`#${h.id} ${h.when} ${h.sid.slice(0, 12)} ${h.from}-${h.to}  ${h.head}`);
    for (const f of h.flags) console.log(`   · ${f.label}：「${f.quote}」— ${f.why}`);
  }
  if (hit.length > 40) console.log(`…还有 ${hit.length - 40} 段没打，全部写在 ${join(dir, 'speaker-check.json')}`);
}

const outPath = join(dir, 'speaker-check.json');
writeFileSync(outPath, JSON.stringify({ at: new Date().toISOString(), day: day || null, checked, totalFlags, hit }, null, 2), 'utf8');
console.log(`\n结果写到：${outPath}`);

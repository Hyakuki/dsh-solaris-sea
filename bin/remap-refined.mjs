#!/usr/bin/env node
/**
 * 把 refined.jsonl 里的手写摘要，按「区间重叠」迁到新切出来的段上。
 *
 * 为什么需要：2026-11-28 修了 logs.js 的 textOf（assistant/message 的正文在
 * data.message.content，不是 data.content），索引里第一次真的有了「我说的」。
 * 于是切段从 213 段变成 486 段，`sid|from|to` 的键几乎全变了，
 * 240 行手写摘要只剩 5 行还套得上 —— 那些是一晚一晚写出来的，不能就这么扔。
 *
 * 办法：旧段 [from,to] 和新段 [from,to] 有交集的，取重叠最多的一段；
 * 重叠覆盖到旧段的 60% 以上才算迁移，否则宁可留着当孤儿（不拿错的糊上去）。
 * 多个旧段落到同一个新段时：重叠最大的那条当 head，其余折进 points。
 *
 *   node bin/remap-refined.mjs           # 只看报告，不动文件
 *   node bin/remap-refined.mjs --write   # 写回去（旧文件留 .bak-<时间>）
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.env.DSH_SOLARIS_SEA || path.join(os.homedir(), '.dsh', 'solaris-sea');
const WRITE = process.argv.includes('--write');
const MIN_COVER = 0.6;

const readJsonl = (p) => {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
};
const keyOf = (r) => `${r.sid}|${r.from}|${r.to}`;
const overlap = (a, b) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from) + 1);

let totalLive = 0, totalMoved = 0, totalDead = 0;

for (const dirName of fs.readdirSync(root)) {
  if (dirName.startsWith('_') || dirName.startsWith('.')) continue;
  const dir = path.join(root, dirName);
  if (!fs.statSync(dir).isDirectory()) continue;
  const index = readJsonl(path.join(dir, 'index.jsonl'));
  const refined = readJsonl(path.join(dir, 'refined.jsonl'));
  if (!index.length || !refined.length) continue;

  const liveKeys = new Set(index.map(keyOf));
  const bySid = new Map();
  for (const ep of index) {
    if (!bySid.has(ep.sid)) bySid.set(ep.sid, []);
    bySid.get(ep.sid).push(ep);
  }

  // 同一旧键可能重复出现（后者覆盖前者）
  const uniq = new Map();
  for (const row of refined) uniq.set(keyOf(row), row);

  const kept = [];
  const buckets = new Map(); // 新键 -> [{row, cover}]
  let live = 0, dead = 0;

  for (const [k, row] of uniq) {
    if (liveKeys.has(k)) { kept.push(row); live += 1; continue; }
    const cands = (bySid.get(row.sid) ?? [])
      .map((ep) => ({ ep, o: overlap(ep, row) }))
      .filter((x) => x.o > 0)
      .sort((a, b) => b.o - a.o);
    if (!cands.length) { dead += 1; continue; }
    const { ep, o } = cands[0];
    const cover = o / Math.max(1, Math.min(ep.to - ep.from + 1, row.to - row.from + 1));
    if (cover < MIN_COVER) { dead += 1; continue; }
    const nk = keyOf(ep);
    if (!buckets.has(nk)) buckets.set(nk, []);
    buckets.get(nk).push({ row, cover });
  }

  const moved = [];
  for (const [nk, list] of buckets) {
    const [sid, from, to] = [nk.slice(0, nk.lastIndexOf('|', nk.lastIndexOf('|') - 1)), null, null];
    const ep = index.find((e) => keyOf(e) === nk);
    list.sort((a, b) => b.cover - a.cover);
    const main = { ...list[0].row, sid: ep.sid, from: ep.from, to: ep.to };
    const extra = list.slice(1).map((x) => x.row);
    if (extra.length) {
      const points = [...(main.points ?? [])];
      for (const r of extra) {
        const line = (r.head ?? '').slice(0, 60);
        if (line && !points.includes(line)) points.push(line);
      }
      main.points = points;
    }
    moved.push(main);
  }

  totalLive += live; totalMoved += moved.length; totalDead += dead;
  console.log(`${dirName}\n  段 ${index.length} · 手写 ${uniq.size} · 直接套上 ${live} · 迁移 ${moved.length} · 落空 ${dead}`);

  if (WRITE && moved.length) {
    const out = [...kept, ...moved];
    const file = path.join(dir, 'refined.jsonl');
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    fs.copyFileSync(file, `${file}.bak-${stamp}`);
    fs.writeFileSync(file, out.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    console.log(`  写回 ${out.length} 行 · 备份 refined.jsonl.bak-${stamp}`);
  }
}

console.log(`\n合计：保留 ${totalLive} · 迁移 ${totalMoved} · 落空 ${totalDead}${WRITE ? '' : '（这是试算，加 --write 才写文件）'}`);

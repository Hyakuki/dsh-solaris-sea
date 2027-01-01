#!/usr/bin/env node
/**
 * bin/doctor.mjs —— 索拉里斯之海体检。几秒钟，只读，不写任何文件。
 *
 * 为什么要有它：11-29 发现索引里十几天只有「他说的」，我自己说的话全被
 * 一句 `if (!text) continue` 静静丢掉了。段数、节点数天天在眼前过，没有
 * 一个数字会告诉你这件事——因为它不报错。体检就是让「不报错的坏」有个
 * 地方露出来。
 *
 * 查六样：
 *   1. 每个工作区的段数、手写摘要、特意记
 *   2. index / refined / manual 能不能逐行解析（坏一行就是文件坏了）
 *   3. 指针抽查：索引说这段多少字，真去读原话还能不能读回那么多
 *   4. 摘要孤儿：refined 里指向已不存在的段（切段变了就会出）
 *   5. 快照：有几份、最新一份多少天前
 *   6. 结论：有致命问题退出码 1
 *
 * 用法：node bin/doctor.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { seaRoot, loadIndexAt, manualLatestRows, manualStatus } from '../src/store.js?v=12';
import { listAllSessions, readRange } from '../src/logs.js?v=9';
import { fmtTime } from '../src/query.js?v=9';

const root = seaRoot(process.env);
const problems = [];
const warns = [];

if (!fs.existsSync(root)) {
  console.error(`数据根不存在：${root}`);
  process.exit(1);
}

const workspaces = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => d.name);

console.log('索拉里斯之海 · 体检');
console.log(`数据根：${root}`);
console.log(`工作区：${workspaces.length} 个`);
console.log('');

const sessions = new Map();
for (const s of listAllSessions(process.env)) sessions.set(s.sid, s);

function parseJsonl(file) {
  if (!fs.existsSync(file)) return { rows: [], bad: 0 };
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim());
  const rows = [];
  let bad = 0;
  for (const line of lines) {
    try {
      rows.push(JSON.parse(line));
    } catch {
      bad += 1;
    }
  }
  return { rows, bad };
}

for (const key of workspaces) {
  const dir = path.join(root, key);
  let idx = [];
  try {
    idx = loadIndexAt(key, process.env);
  } catch (e) {
    problems.push(`${key}: 索引读不出来（${e.message}）`);
    continue;
  }
  if (!idx.length) continue;

  const index = parseJsonl(path.join(dir, 'index.jsonl'));
  const refined = parseJsonl(path.join(dir, 'refined.jsonl'));
  const manual = parseJsonl(path.join(dir, 'manual.jsonl'));

  const liveKeys = new Set(idx.map((ep) => `${ep.sid}|${ep.from}|${ep.to}`));
  const refinedKeys = new Set(refined.rows.map((r) => `${r.sid}|${r.from}|${r.to}`));
  const orphan = [...refinedKeys].filter((k) => !liveKeys.has(k)).length;
  const covered = [...liveKeys].filter((k) => refinedKeys.has(k)).length;

  const latestManual = manualLatestRows(manual.rows);
  const pending = latestManual.filter((r) => manualStatus(r) === 'pending');
  const superseded = latestManual.filter((r) => manualStatus(r) === 'superseded');
  console.log(`[${key}]`);
  console.log(
    `  索引 ${idx.length} 段 · 手写摘要 ${refinedKeys.size} 条（覆盖 ${covered} 段）· 特意记 ${latestManual.length} 条`
      + (pending.length ? ` · 待核对 ${pending.length}` : '')
      + (superseded.length ? ` · 已被取代 ${superseded.length}` : ''),
  );
  if (pending.length) {
    const msg = `待核对 ${pending.length} 条：${pending.map((r) => r.key).join('；').slice(0, 120)}`;
    console.log(`  · ${msg}`);
    warns.push(`${key}: ${msg}`);
  }

  if (index.bad || refined.bad || manual.bad) {
    const msg = `解析失败：index ${index.bad} / refined ${refined.bad} / manual ${manual.bad} 行`;
    console.log(`  ✗ ${msg}`);
    problems.push(`${key}: ${msg}`);
  } else {
    console.log('  ✓ 三个文件都能逐行解析');
  }

  if (orphan > 0) {
    const msg = `摘要孤儿 ${orphan} 条（指向已不存在的段）`;
    console.log(`  · ${msg}`);
    warns.push(`${key}: ${msg}`);
  }

  // ── 指针抽查：这段话索引说有多少字，原话还读不读得回来 ──────────
  const byChars = [...idx].sort((a, b) => b.chars - a.chars);
  const oldest = [...idx].sort((a, b) => a.startTs - b.startTs)[0];
  const newest = [...idx].sort((a, b) => b.startTs - a.startTs)[0];
  const picks = [];
  if (byChars[0]) picks.push(['最重', byChars[0]]);
  for (const [label, ep] of [['最老', oldest], ['最新', newest]]) {
    if (ep && !picks.some(([, p]) => p.id === ep.id)) picks.push([label, ep]);
  }

  for (const [label, ep] of picks) {
    const s = sessions.get(ep.sid);
    if (!s) {
      const msg = `指针抽查（${label}）#${ep.id}：找不到会话 ${String(ep.sid).slice(0, 8)}`;
      console.log(`  ✗ ${msg}`);
      problems.push(`${key}: ${msg}`);
      continue;
    }
    let back = 0;
    try {
      back = readRange(s, ep.from, ep.to).reduce((n, m) => n + String(m.text ?? '').length, 0);
    } catch (e) {
      const msg = `指针抽查（${label}）#${ep.id}：读原话抛错（${e.message}）`;
      console.log(`  ✗ ${msg}`);
      problems.push(`${key}: ${msg}`);
      continue;
    }
    const ratio = ep.chars ? back / ep.chars : 0;
    const ok = ratio > 0.7 && ratio < 1.6;
    console.log(
      `  ${ok ? '✓' : '✗'} 指针抽查（${label}）#${ep.id} ${fmtTime(ep.startTs)}：索引说 ${ep.chars} 字，读回 ${back} 字`,
    );
    if (!ok) problems.push(`${key}: 指针失效 #${ep.id}（索引 ${ep.chars} 字 → 读回 ${back} 字）`);
  }

  // 说话人分布：整库一边倒就是「读错字段」的样子
  let he = 0;
  let me = 0;
  for (const ep of idx) {
    he += ep.voices?.he ?? 0;
    me += ep.voices?.me ?? 0;
  }
  if (he > 0 && me === 0) {
    const msg = `整库「我说的」为 0，而「他说的」有 ${he} 条——先查 src/logs.js 的 textOf()`;
    console.log(`  ✗ ${msg}`);
    problems.push(`${key}: ${msg}`);
  } else {
    console.log(`  · 说话：他 ${he} / 我 ${me}`);
  }

  console.log('');
}

// ── 快照 ────────────────────────────────────────────────────────────
const bdir = path.join(root, '_backup');
const snaps = fs.existsSync(bdir) ? fs.readdirSync(bdir).filter((n) => n.endsWith('.tgz')).sort() : [];
console.log(`快照：${snaps.length} 份`);
if (!snaps.length) {
  console.log('  ✗ 一份都没有——记忆现在只有单份');
  problems.push('没有备份快照');
} else {
  const newestSnap = snaps[snaps.length - 1];
  const st = fs.statSync(path.join(bdir, newestSnap));
  const days = Math.floor((Date.now() - st.mtimeMs) / 86400000);
  console.log(`  最新 ${newestSnap}（${(st.size / 1048576).toFixed(2)} MB，${days} 天前）`);
  if (days > 7) warns.push(`最新快照已经 ${days} 天前`);
}

console.log('');
if (problems.length) {
  console.error(`结论：有 ${problems.length} 个问题`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
if (warns.length) {
  console.log(`结论：能用，但有 ${warns.length} 处该留意`);
  for (const w of warns) console.log(`  · ${w}`);
} else {
  console.log('结论：都正常。');
}

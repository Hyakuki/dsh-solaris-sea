#!/usr/bin/env node
/**
 * bin/replay.mjs — 夜间回放（0.11.0）。
 *
 * 从最近这些天里，挑「有分量但快被忘掉」的片段，给它们加固一点牢固度（stability）。
 * 只涨稳固度，不伪造「有用」反馈；也不改原文。
 *
 *   node bin/replay.mjs --cwd <工作区>            # 只列候选，不写
 *   node bin/replay.mjs --cwd <工作区> --write    # 给前几条加固并记流水
 *   --days 21   回看几天（默认 21）
 *   --limit 3   最多几条（默认 3）
 *   --amount 0.6 每次加固涨多少稳定性
 */
import process from 'node:process';
import path from 'node:path';
import * as store from '../src/store.js?v=11';
import * as rehearse from '../src/rehearse.js?v=2';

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

const { opt } = parse(process.argv.slice(2));
const cwd = opt.cwd || process.env.SEA_CWD || process.cwd();
const env = process.env;
const now = Date.now();
const days = Math.max(1, Number(opt.days) || 21);
const limit = Math.max(1, Number(opt.limit) || 3);
const amount = Number.isFinite(Number(opt.amount)) ? Number(opt.amount) : 0.6;
const write = Boolean(opt.write);

let index = [];
try { index = store.loadIndex(cwd, env); } catch { index = []; }
if (!index.length) {
  console.log(`这个工作区没有索引：${cwd}（用 --cwd 指到真实工作区）`);
  process.exit(0);
}

const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const candidates = [];
for (const ep of index) {
  const endTs = Number(ep.endTs ?? ep.startTs) || 0;
  if (!endTs) continue;
  const ageDays = (now - endTs) / 86400000;
  if (ageDays > days || ageDays < 0) continue;
  // 索引里的 weight 是归一化后的分数（实测多在 0.2~0.9），低于 0.6 的是流水账，不加固。
  if ((ep.weight ?? 0) < 0.6) continue;
  const g = rehearse.growthOf(cwd, ep, env);
  if (g.lastReplay && now - Number(g.lastReplay) < 14 * 86400000) continue;
  const A = rehearse.retrievabilityOf(cwd, ep, now, env);
  const value = (ep.weight ?? 1) * (1 + 0.2 * Math.min(1, (ep.voices?.he ?? 0) / 5));
  const score = value * (1 - A);
  if (score <= 0) continue;
  candidates.push({ ep, ageDays, A, score, stability: rehearse.stabilityOf(cwd, ep, env) });
}
candidates.sort((a, b) => b.score - a.score || b.ep.endTs - a.ep.endTs);
const picked = candidates.slice(0, limit);

console.log('索拉里斯之海 · 夜间回放');
console.log(`工作区：${cwd}`);
console.log(`回看 ${days} 天 · 候选 ${candidates.length} 段 · ${write ? '写入加固' : '只列不写（加 --write 才写）'}`);
for (const { ep, ageDays, A, score, stability } of picked) {
  console.log(`- #${ep.id} ${dayKey(ep.endTs ?? ep.startTs)}  ${String(ep.head ?? '').slice(0, 80)}`);
  console.log(`    年龄 ${ageDays.toFixed(1)} 天 · 记得住 ${(A * 100).toFixed(0)}% · S=${stability.toFixed(1)} · 回放分 ${score.toFixed(2)} · ${ep.sid} seq ${ep.from}-${ep.to}`);
}
if (!picked.length) console.log('（没有需要回放加固的片段）');

if (write && picked.length) {
  for (const { ep } of picked) {
    const r = rehearse.reinforce(cwd, ep, amount, env);
    try {
      store.appendJsonl(path.join(store.seaDir(cwd, env), 'replay.jsonl'), {
        at: now, sid: ep.sid, from: ep.from, to: ep.to, amount,
        stability: r ? Number(Number(r.stability || 1).toFixed(3)) : null,
      });
    } catch { /* 流水记不上不影响加固 */ }
  }
  console.log(`已加固 ${picked.length} 条，每条稳定性 +${amount}；流水记在 replay.jsonl。`);
}
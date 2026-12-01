#!/usr/bin/env node
// 压舱石：把「还没写摘要的旧段」按天排成一块能翻的石头。
//
// 它不分类、不写摘要、不进星图、不占每轮预算。
// 每段一行：时间 + 那天他说的第一句话前三十字 + 指针（会话前八位 · seq 范围）。
// 展开一行 = 拿指针去 sea_read 取原话，不让这块石替原话归纳。
//
// 状态是 sealed（封存）：不删除、不再每轮用，随时能取回。
//
// 用法：
//   node bin/ballast.mjs --cwd "C:\Users\Mioko\Documents\deepseek-harness\default-workspace"
//   node bin/ballast.mjs --cwd <工作区> --write     （写文件，写前备份）
//   node bin/ballast.mjs --cwd <工作区> --days 30   （只看最近 30 天）

import fs from 'node:fs';
import path from 'node:path';
import { loadIndex, seaDir, readJsonl, writeFileAtomic, backupBeforeOverwrite } from '../src/store.js';
import { listSessions, readSessionMessages } from '../src/logs.js';

function parseArgs(argv) {
  const args = { write: false, days: 0 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cwd') args.cwd = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--days') args.days = Number(argv[++i]);
    else if (a === '--write') args.write = true;
  }
  return args;
}

const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const clip = (s, n) => {
  const t = clean(s);
  return t.length > n ? t.slice(0, n) + '…' : t;
};

const dayOf = (ts) => {
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const timeOf = (ts) => {
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
};

const keyOf = (ep) => `${ep.sid}|${ep.from}|${ep.to}`;

// 会话号只留后面那段，否则每行都是 "session-"，看不出是哪一间屋子
const shortSid = (sid) => String(sid).replace(/^session-/, '').slice(0, 8);

// 数中文字：判断一句话是不是「像人说的」。
// 那几天他常常整段贴命令行和路径，那种开头放进压舱石等于没写。
const chinese = (s) => (String(s ?? '').match(/[\u4e00-\u9fa5]/g) ?? []).length;
// 「像人说的话」：中文字够多、而且不是一整段命令/路径（中文占比太低的就是贴进来的东西）。
// 判据是中文占比而不是「有没有中文」——"安装 dsh-tts-bridge T_RESOLVE_FA…" 也有四个中文字，
// 但它读出来跟没写一样。
const looksLikeTalk = (s) => {
  const text = String(s ?? '').trim();
  if (!text) return false;
  const head = text.slice(0, 240);
  const cn = chinese(head);
  return cn >= 6 && cn / head.length >= 0.2;
};

function main() {
  const args = parseArgs(process.argv);
  const cwd = args.cwd;
  if (!cwd) {
    console.error('要给一个工作区：node bin/ballast.mjs --cwd "<工作区路径>"');
    process.exit(1);
  }

  const index = loadIndex(cwd);
  if (index.length === 0) {
    console.error(`这个工作区一段记忆都没有：${cwd}`);
    process.exit(1);
  }

  const dir = seaDir(cwd);
  const refinedFile = path.join(dir, 'refined.jsonl');
  const refined = fs.existsSync(refinedFile) ? readJsonl(refinedFile) : [];
  const has = new Set(refined.map(keyOf));

  // 缺摘要的段：refined 里没有这个键。bulk 段是工具输出，不算记忆，跳过。
  const missing = index.filter((ep) => !ep.bulk && !has.has(keyOf(ep)));

  const cutoff = args.days > 0 ? Date.now() - args.days * 86400_000 : 0;
  const picked = cutoff ? missing.filter((ep) => (ep.startTs > 1e12 ? ep.startTs : ep.startTs * 1000) >= cutoff) : missing;

  // 按会话分组，每个会话只读一次日志
  const sessions = listSessions(cwd);
  const bySid = new Map();
  for (const ep of picked) {
    if (!bySid.has(ep.sid)) bySid.set(ep.sid, []);
    bySid.get(ep.sid).push(ep);
  }

  let opened = 0;
  let failed = 0;
  for (const [sid, eps] of bySid) {
    const session = sessions.find((s) => s.sid === sid);
    if (!session) {
      failed += eps.length;
      console.error(`[缺口] 找不到会话 ${sid.slice(0, 8)}——这段的指针指空了`);
      continue;
    }
    let msgs;
    try {
      msgs = readSessionMessages(session);
    } catch (e) {
      failed += eps.length;
      console.error(`[缺口] ${sid.slice(0, 8)} 读不出来：${e.message}`);
      continue;
    }
    opened++;
    // seq -> 该条消息（取区间第一条他会话里说的话用）
    const byS = new Map(msgs.map((m) => [m.seq, m]));
    for (const ep of eps) {
      // 找他这一段里「像人说的」第一句：那几天他常整段贴命令行和路径，
      // 那种开头放进石头等于没写（"--- winget ---"、"<path>C:\…"）。
      // 他一句都不像人话（整段在装东西）就退一步用我那一条——
      // 我说的一般是中文，至少能看出那天到底在干什么。
      let first = null;
      let mine = null;
      let fallback = null;
      for (let s = ep.from; s <= ep.to; s++) {
        const m = byS.get(s);
        if (!m) continue;
        if (m.role === 'user') {
          if (!fallback) fallback = m;
          if (!first && looksLikeTalk(m.text)) first = m;
        } else if (m.role === 'assistant' && (!mine || chinese(m.text) > chinese(mine.text))) {
          mine = m;
        }
      }
      const lineFrom = first
        ?? (mine && looksLikeTalk(mine.text) ? mine : null)
        ?? fallback
        ?? byS.get(ep.from)
        ?? null;
      ep._line = lineFrom ? clip(lineFrom.text, 30) : '（这一段的原话没读出来）';
      ep._who = first ? '他说' : lineFrom === mine ? '我说' : '';
    }
  }

  // 按天汇总
  const byDay = new Map();
  for (const ep of picked) {
    const d = dayOf(ep.startTs);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(ep);
  }
  const days = [...byDay.keys()].sort();

  const head = [
    '# 压舱石',
    '',
    '状态：**sealed**（封存——不删除、不再每轮用，随时能取回原话）。',
    '',
    '这块石压着的是「还没写摘要的旧段」：不分类、不写摘要、不进星图、不占每轮预算。',
    '每段一行，一行就是一段：时间 + 那一段里第一句像人说的话（前三十字）+ 指针。',
    '他那天一句人话都没有（整段在贴命令和路径）时，用我说的那句顶上，前面标「（我说）」——至少能看出那天在干什么。',
    '要展开哪一行，拿指针去取原话——不让这块石替原话归纳。',
    '',
    `共 ${picked.length} 段 · ${days.length} 天 · 生成于 ${new Date().toLocaleString('zh-CN')}`,
    '',
  ];

  const body = [];
  for (const d of days) {
    body.push(`## ${d}`);
    const eps = byDay.get(d).sort((a, b) => a.startTs - b.startTs);
    for (const ep of eps) {
      const kb = ep.chars >= 1000 ? `${(ep.chars / 1000).toFixed(1)}k` : `${ep.chars}`;
      body.push(`- ${timeOf(ep.startTs)} ${ep._line} · ${shortSid(ep.sid)} · ${ep.from}-${ep.to} · ${kb}`);
    }
    body.push('');
  }

  const text = [...head, ...body].join('\n');

  if (!args.write) {
    // 只试算：打印统计 + 头三天样例
    console.log(`缺摘要 ${missing.length} 段${cutoff ? `（近 ${args.days} 天 ${picked.length} 段）` : ''} · ${days.length} 天 · 读了 ${opened} 个会话${failed ? ` · 指针落空 ${failed} 段` : ''}`);
    console.log('');
    for (const d of days.slice(0, 3)) {
      console.log(`## ${d}`);
      for (const ep of byDay.get(d).slice(0, 4)) {
        const kb = ep.chars >= 1000 ? `${(ep.chars / 1000).toFixed(1)}k` : `${ep.chars}`;
        console.log(`- ${timeOf(ep.startTs)} ${ep._line} · ${shortSid(ep.sid)} · ${ep.from}-${ep.to} · ${kb}`);
      }
      console.log('');
    }
    console.log('（这是试算。真要写文件：加 --write）');
    return;
  }

  const out = args.out ?? path.join(dir, '压舱石.md');
  const backup = backupBeforeOverwrite(out);
  writeFileAtomic(out, text);
  console.log(`写好 ${picked.length} 段 · ${days.length} 天`);
  console.log(`文件：${out}`);
  if (backup) console.log(`上一版备份：${backup}`);
}

main();

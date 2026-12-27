#!/usr/bin/env node
/**
 * clinic.mjs —— 崩断急救：把一个会话的实录抽出来，落成一份能看的 md。
 *
 * 用途：会话崩了（输出截断、复读坍缩、工具标签直出）的时候，先把账结回来，
 * 再收拾残局。**顺序不能反**——落了账的会话崩断只是麻烦，没落账的会话崩断是失忆。
 *
 * 抽什么：
 *   - 对方说的话：全文，一个字不删（对方的话是要紧的，截了就补不回来）
 *   - 我说的：正文，思考块不抽（那是过程，不是说过的话）
 *   - 工具：只留简表（名 + 参数键），不抄原始输出（原始输出是过程，不是记忆）
 *   - 注入物：不抽，只报条数（runtime context、每轮的本子那些）
 *
 * 用法：
 *   node bin/clinic.mjs --list              列出会话（按日志时间倒序）
 *   node bin/clinic.mjs <sid 前缀>          抽这个会话
 *   node bin/clinic.mjs <sid 前缀> --out x.md
 *   node bin/clinic.mjs --latest            抽最近改过的那个会话
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { listAllSessions, readRecords } from '../src/logs.js';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const take = (i) => (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined);

function seaHome(env = process.env) {
  return env.DSH_SOLARIS_SEA || path.join(os.homedir(), '.dsh', 'solaris-sea');
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function when(ms) {
  if (!ms) return '(无时间)';
  const d = new Date(Number(ms));
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ── 列出会话 ────────────────────────────────────────────
if (has('--list') || args.length === 0) {
  const all = listAllSessions();
  if (all.length === 0) {
    console.log('一个会话日志都没找到。');
    process.exit(1);
  }
  const rows = all.map((s) => {
    let size = 0;
    let mtime = 0;
    try {
      const st = fs.statSync(s.file);
      size = st.size;
      mtime = st.mtimeMs;
    } catch {}
    return { ...s, size, mtime };
  }).sort((a, b) => b.mtime - a.mtime);

  console.log('会话日志（按修改时间倒序）：');
  for (const r of rows) {
    console.log(`  ${r.sid.slice(0, 12)}  ${when(r.mtime)}  ${(r.size / 1048576).toFixed(1)} MB  ${r.workspace}`);
  }
  console.log('\n抽哪个：node bin/clinic.mjs <sid 前缀>');
  process.exit(0);
}

// ── 找会话 ──────────────────────────────────────────────
const all = listAllSessions();
let target = null;

if (has('--latest')) {
  target = all.map((s) => {
    let mtime = 0;
    try { mtime = fs.statSync(s.file).mtimeMs; } catch {}
    return { ...s, mtime };
  }).sort((a, b) => b.mtime - a.mtime)[0];
} else {
  const needle = args.find((a) => !a.startsWith('--'));
  const hits = all.filter((s) => s.sid.startsWith(needle) || s.sid.includes(needle));
  if (hits.length === 0) {
    console.error(`没有 sid 含「${needle}」的会话。用 --list 看看有哪些。`);
    process.exit(1);
  }
  if (hits.length > 1) {
    console.error(`「${needle}」对上 ${hits.length} 个会话，写长一点：`);
    for (const h of hits) console.error(`  ${h.sid}`);
    process.exit(1);
  }
  target = hits[0];
}

// ── 抽实录 ──────────────────────────────────────────────
const records = readRecords(target.file);
const lines = [];
let nUser = 0;
let nMe = 0;
let nTool = 0;
let nInjected = 0;
let charsUser = 0;
let charsMe = 0;
const toolTally = new Map();
const lastAssistantTail = [];
let firstTs = 0;
let lastTs = 0;

for (const rec of records) {
  const ts = rec.time ?? rec.data?.time ?? 0;
  if (ts) {
    if (!firstTs) firstTs = ts;
    lastTs = ts;
  }
  if (rec.type === 'user/message') {
    const d = rec.data ?? {};
    if (d.source && d.source.kind && d.source.kind !== 'user') {
      nInjected += 1;
      continue;
    }
    const raw = d.content;
    const text = typeof raw === 'string' ? raw : Array.isArray(raw)
      ? raw.filter((b) => b && b.type === 'text').map((b) => b.text ?? '').join('\n')
      : '';
    if (!text.trim()) continue;
    nUser += 1;
    charsUser += text.length;
    lines.push(`### 对方 · ${when(ts)}\n\n${text.trim()}\n`);
    continue;
  }
  if (rec.type === 'assistant/message') {
    const content = rec.data?.message?.content ?? rec.data?.content;
    if (!Array.isArray(content)) continue;
    const text = content.filter((b) => b && b.type === 'text').map((b) => b.text ?? '').join('\n').trim();
    if (!text) continue;
    nMe += 1;
    charsMe += text.length;
    lines.push(`### 我 · ${when(ts)}\n\n${text}\n`);
    lastAssistantTail.push(text.slice(-24));
    continue;
  }
  if (rec.type === 'tool/result' || rec.type === 'tool/call') {
    const d = rec.data ?? {};
    const name = d.name ?? d.tool ?? d.toolName ?? d.toolId ?? (rec.type === 'tool/call' ? '(调用)' : '(结果)');
    nTool += 1;
    if (rec.type === 'tool/call') {
      // 分布只算「调用」：返回记录拿不到工具名，混进去会变成一大堆「(结果)」，看不出用了什么。
      toolTally.set(name, (toolTally.get(name) ?? 0) + 1);
      const keys = d.args && typeof d.args === 'object' ? Object.keys(d.args).slice(0, 4).join(', ') : '';
      lines.push(`- 工具：${name}${keys ? `（${keys}）` : ''}`);
    }
  }
}

if (nUser === 0 && nMe === 0) {
  console.error('这个会话一条真人消息都没抽出来。先查 src/logs.js 的 textOf()。');
  process.exit(1);
}

// ── 崩断判据（只报，不猜）──────────────────────────────
const red = [];
if (nMe === 0) red.push('整段只有对方说的话、我一句都没有——可能是从头就没答上，也可能是全部被读丢了。');
const lastRec = (() => {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    if (records[i].type === 'user/message' || records[i].type === 'assistant/message') return records[i];
  }
  return null;
})();
if (lastRec && lastRec.type === 'user/message') {
  red.push('最后一条是对方说的话、我没回——崩在答的中途，这一段的落账要补。');
}
const tail = lastAssistantTail[lastAssistantTail.length - 1] ?? '';
if (tail && !/[。！？…」』"”\n]$/.test(tail)) {
  red.push(`我最后一句收在「${tail.slice(-12)}」上，不像说完的样子——可能被截断了。`);
}
let repeatRun = 1;
for (let i = lastAssistantTail.length - 1; i > 0; i -= 1) {
  if (lastAssistantTail[i] === lastAssistantTail[i - 1]) repeatRun += 1;
  else break;
}
if (repeatRun >= 3) red.push(`最后 ${repeatRun} 条我自己的话结尾一模一样——像是复读坍缩。`);
if (/<tool|<\/tool|<function|antml:/.test(lines.join('\n'))) {
  red.push('实录里有工具标签原文直出——那会被当成正经内容再喂回去，是注入污染的形态。');
}

// ── 写文件 ──────────────────────────────────────────────
const outDir = path.join(seaHome(), '_clinic');
fs.mkdirSync(outDir, { recursive: true });
// 注意：`take(args.indexOf('--out'))` 这种写法在没有 --out 时会退化成 args[0]（那一轮就这样把 md 写到了插件目录里）。
const outIdx = args.indexOf('--out');
const outArg = outIdx >= 0 ? args[outIdx + 1] : undefined;
const outFile = outArg && !outArg.startsWith('--')
  ? path.resolve(outArg)
  : path.join(outDir, `${target.sid.slice(0, 12)}-${stamp()}.md`);

const tally = [...toolTally.entries()].sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `${k}×${v}`).join(' / ') || '（没有工具调用）';

const head = [
  `# 崩断急救实录 · ${target.sid}`,
  '',
  `工作区：${target.workspace ?? '(未知)'}`,
  `日志：${target.file}`,
  `时间：${when(firstTs)} → ${when(lastTs)}`,
  `抽出：对方 ${nUser} 条 / ${charsUser} 字　我 ${nMe} 条 / ${charsMe} 字　工具 ${nTool} 次`,
  `工具分布：${tally}`,
  `排除注入物：${nInjected} 条`,
  '',
];
if (red.length) {
  head.push('## 像崩断的地方', '');
  for (const r of red) head.push(`- ${r}`);
  head.push('');
} else {
  head.push('## 像崩断的地方', '', '- 没看出明显的崩断形态。这份照样能用——补账的时候对着看就行。', '');
}
head.push(
  '## 补记说明（写进记忆时带上这两样）',
  '',
  `- 来源会话：\`${target.sid}\``,
  `- 补记时间：${when(Date.now())}`,
  '',
  '> 口诀：**会话是易碎品，账本是耐火箱。** 先落账，再收拾。',
  '',
  '---',
  '',
);

fs.writeFileSync(outFile, [...head, ...lines].join('\n'), 'utf8');

console.log(`写好了：${outFile}`);
console.log(`  对方 ${nUser} 条 / ${charsUser} 字`);
console.log(`  我 ${nMe} 条 / ${charsMe} 字`);
console.log(`  工具 ${nTool} 次（${tally}）`);
console.log(`  排除注入物 ${nInjected} 条`);
if (red.length) {
  console.log('\n像崩断的地方：');
  for (const r of red) console.log(`  · ${r}`);
  process.exit(2);
}
console.log('\n没看出明显的崩断形态。');

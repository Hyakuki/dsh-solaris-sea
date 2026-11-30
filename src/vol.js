// 卷 —— 记忆的抽屉。
//
// 为什么有这个文件：CLI（bin/vol.mjs）和插件工具（src/index.js 里的 sea_vol）
// 要走同一套解析。两套各写一遍，早晚分叉，到时候卷里的条目在终端里看得见、
// 在对话里看不见，我还得猜是哪边坏了。所以解析只写在这里。

import fs from 'node:fs';
import path from 'node:path';
import { seaDir, seaRoot } from './store.js';

// 不传工作区时自己去找卷在哪个工作区。
// 不能拿 process.cwd() 当工作区——那是插件目录，会得到一个空目录（11-30 踩过）。
export function pickVolDir(env = process.env) {
  const root = seaRoot(env);
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== '_backup')
      .map((d) => d.name);
  } catch {
    return null;
  }
  const count = (file) => {
    try {
      return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').length;
    } catch {
      return 0;
    }
  };
  const cands = names.map((n) => {
    const vol = path.join(root, n, '卷');
    let md = 0;
    try {
      md = fs.readdirSync(vol).filter((f) => f.endsWith('.md')).length;
    } catch {
      md = 0;
    }
    return { vol, md, eps: count(path.join(root, n, 'index.jsonl')) };
  }).filter((x) => x.md > 0 && x.eps > 0).sort((a, b) => b.eps - a.eps);
  return cands.length > 0 ? cands[0].vol : null;
}

export function resolveVolDir({ cwd, env } = {}) {
  if (cwd) return path.join(seaDir(path.resolve(cwd), env), '卷');
  return pickVolDir(env);
}

export function volFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
}

// 格式约定：`## 条目名` 开条目，它下面的 `- ` 行是要点。
// 没有二级标题的卷也认：顶层 `- ` 行当条目（老格式兼容）。
export function readVol(dir, file) {
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  const lines = text.split(/\r?\n/);
  const title = (lines.find((l) => l.startsWith('# ')) ?? '').slice(2).trim() || file.replace(/\.md$/, '');
  const grab = (label) => {
    const line = lines.find((l) => l.startsWith(`${label}：`));
    return line ? line.slice(label.length + 1).trim() : '';
  };

  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (line.startsWith('## ')) {
      cur = { name: line.slice(3).trim(), points: [] };
      blocks.push(cur);
    } else if (line.startsWith('- ')) {
      const point = line.slice(2).trim();
      if (cur) cur.points.push(point);
      else blocks.push({ name: point, points: [], loose: true });
    }
  }

  return { file, title, about: grab('收的是'), why: grab('翻它是为了'), blocks, text };
}

export function volsIn(dir) {
  return volFiles(dir).map((f) => readVol(dir, f));
}

// 目录：卷名 + 条目名 + 卷首。这是「看见自己没想起来的东西」的那一眼。
export function listVols(dir) {
  return volsIn(dir).map((v) => ({
    title: v.title,
    about: v.about,
    why: v.why,
    names: v.blocks.map((b) => b.name),
    count: v.blocks.length,
  }));
}

export function showVol(dir, name) {
  const want = String(name ?? '').trim();
  const hit = volsIn(dir).find((v) => v.title === want || v.file === `${want}.md` || v.file === want);
  return hit ?? null;
}

export function findInVols(dir, term) {
  const t = String(term ?? '').trim().toLowerCase();
  if (!t) return [];
  const out = [];
  for (const v of volsIn(dir)) {
    for (const b of v.blocks) {
      const hitName = b.name.toLowerCase().includes(t);
      const hits = b.points.filter((p) => p.toLowerCase().includes(t));
      if (!hitName && hits.length === 0) continue;
      out.push({ vol: v.title, name: b.name, hitName, points: hits });
    }
  }
  return out;
}

// 原子写：写坏了卷就废了，而卷是我手写的
export function addToVol(dir, name, body) {
  const want = String(name ?? '').trim();
  const line = String(body ?? '').trim();
  if (!want || !line) throw new Error('要写哪一卷、写什么？');
  const file = volFiles(dir).find((f) => f === `${want}.md` || f === want);
  if (!file) throw new Error(`没有这一卷：${want}（不自动建卷：卷名和卷首是有意思的，得人写）`);
  const full = path.join(dir, file);
  const old = fs.readFileSync(full, 'utf8');
  const next = `${old.replace(/\s*$/, '')}\n${line}\n`;
  fs.writeFileSync(`${full}.tmp`, next, 'utf8');
  fs.renameSync(`${full}.tmp`, full);
  return { file, line };
}

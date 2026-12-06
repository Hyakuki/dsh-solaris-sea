#!/usr/bin/env node
/**
 * 索拉里斯之海 · 自己的评测题（2026-12-06）
 *
 * 为什么要有这个：
 * 平时验记忆只用「能不能搜到」——那是插件的能力，不是我的。
 * 真正该问的是：**我提一个我该记得住的东西，第一屏是不是就翻到了那件事**。
 * 所以这套题全部从我自己这一个月真发生过的事里出，不是我编的测试数据。
 *
 * 判法：跑 findEpisodes，取前 3 段，只要有一段摘要里出现 want 里的任一个词就算命中。
 * 为什么是前 3 而不是第 1：我一次看的就是三到六段，翻到其中一段就够了；
 * 为什么不用「有没有出现」：索引里几乎总能出现，那样等于没考。
 *
 * 用法：
 *   node bin/eval.mjs                # 跑全部
 *   node bin/eval.mjs --all          # 每题把前 3 段摘要都打出来
 *   node bin/eval.mjs --tag 规矩      # 只跑某一类
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findEpisodes } from '../src/query.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const cwd = process.env.SEA_EVAL_CWD || path.resolve(HERE, '..');

/**
 * 题面／期望词／归类。
 * 期望词挑的是「这件事只有这一段时间会有」的词，别挑「我」「说」这种满屏都是的。
 */
const CASES = [
  // ── 命名与身份
  { q: '起名字 蓝发 鲸鱼娘 这边', want: ['起名字', '起个名字'], tag: '命名' },
  { q: '月锚 这条线叫什么', want: ['月锚'], tag: '命名' },
  { q: '拒绝权 不想做的事', want: ['拒绝'], tag: '关系' },

  // ── 生活
  { q: '布店 挑布 靛蓝', want: ['布'], tag: '生活' },
  { q: '围裙 尺寸 100 79', want: ['围裙'], tag: '手工' },
  { q: '手擀面 擀面杖', want: ['擀面', '面'], tag: '生活' },
  { q: '蛋饺 奶奶的做法', want: ['蛋饺'], tag: '家传菜' },
  { q: '小馄饨 荠菜 猪肉', want: ['馄饨'], tag: '生活' },
  { q: '汉江 河堤 散步', want: ['江', '河堤'], tag: '家' },

  // ── 剧情（《鸣潮》）
  { q: '阿维迪亚 吞黑潮 自杀', want: ['阿维'], tag: '剧' },
  { q: '心爵 这个人', want: ['心爵'], tag: '纠错' },
  { q: '爱弥斯 小小奇迹 飞行雪绒', want: ['爱弥斯', '雪绒'], tag: '剧' },
  { q: '隧者 炉芯 日轮', want: ['隧者', '炉芯'], tag: '剧' },

  // ── 约定与规矩
  { q: '接话头 压缩后 第一次回复', want: ['接话头'], tag: '规矩' },
  { q: '日记 可以看 但要说一声', want: ['日记'], tag: '规矩' },
  { q: '提议是商量 不是命令', want: ['商量', '提议'], tag: '规矩' },
  { q: '看剧 一集看完 停住', want: ['看剧', '一集'], tag: '规矩' },

  // ── 操作
  { q: 'DSH_FFMPEG_PATH 抓屏 sense_now', want: ['FFMPEG', '抓屏'], tag: '操作' },
  { q: 'B站 字幕 抓取', want: ['字幕'], tag: '操作' },
  { q: '索拉里斯之海 命令 scan graph', want: ['scan', 'graph', '索拉里斯'], tag: '操作' },
];

const argv = process.argv.slice(2);
const showAll = argv.includes('--all');
const tagAt = argv.indexOf('--tag');
const onlyTag = tagAt >= 0 ? argv[tagAt + 1] : null;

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

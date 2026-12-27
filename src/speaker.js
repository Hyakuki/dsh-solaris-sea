/**
 * 落账前的说话人核对。
 *
 * 思路搬自 companion-memory 的 src/speaker.mjs（MIT），改了三处：
 *   ① 引号字符集扩到「」『』“”"——我们平时写的是直角引号；
 *   ② 加第三道「转述没有出处」——治的是「把自己想出来的话记成他说的」；
 *   ③ 三道都只列出、不硬拒。
 *
 * 为什么要③：看剧的段里大量台词是我念的、他没打字，硬拦会把好 head 一起拦掉。
 * 列出来给我看，我在下一次写的时候改。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readOriginal } from './query.js';

/**
 * 用户称呼别称：可用环境变量 DSH_SOLARIS_USER_ALIASES 或插件根目录下
 * 本地忽略文件 user-alias.local.txt（逗号/换行分隔）配置，不写死在仓库里。
 */
function userAliases() {
  const raw = [];
  if (process.env.DSH_SOLARIS_USER_ALIASES) raw.push(process.env.DSH_SOLARIS_USER_ALIASES);
  try {
    raw.push(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'user-alias.local.txt'), 'utf8'));
  } catch { /* 没有本地别称文件就用默认 */ }
  return raw.join(',')
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}
const WHO = ['他', '对方', ...userAliases()].join('|');

/** 去掉空白、标点、符号，统一小写。 */
const norm = (s) => String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();

/** 二字组集合。中文没有分词，二字组够用（companion-memory 实测与向量检索打平）。 */
function grams(s) {
  const out = new Set();
  const t = norm(s);
  for (let i = 0; i + 1 < t.length; i += 1) out.add(t.slice(i, i + 2));
  return out;
}

/** g 里有多少比例出现在 t 里。 */
function cover(g, t) {
  if (!g.size) return 0;
  let hit = 0;
  for (const x of g) if (t.includes(x)) hit += 1;
  return hit / g.size;
}

/** 引号里的原话。直角引号和弯引号都认。 */
const QUOTE_RE = /[“"「『]([^”"」』]{2,80})[”"」』]/g;

/** 「他说 / 对方说 / 他让我 / 他答应」后面那截。 */
const CLAIM_RE = new RegExp(
  `(?:${WHO})(?:又|还|就|也|先|只)?(?:说|问|答应|讲|让|叫|同意|觉得|提到|告诉)(?:过|了)?[:：，]?([^。；！？\\n]{2,60})`,
  'g',
);

/** 只抓「转述」，不抓「他刚才说的那句」这类当场承接——那种不需要查出处。 */
const REPORT_RE = new RegExp(
  `(?:${WHO})(?:说|答应|同意|让|叫|告诉我|提到)(?:过|了)?[:：，]?([^。；！？\\n]{4,60})`,
  'g',
);

/** 引号前面是不是「转述他」的引导语。 */
const LEAD_RE = new RegExp(`(?:${WHO})(?:又|还|就|也)?(?:说|讲|问|告诉|提到)(?:过|了)?[:：，\\s]*$`);

function rowsOf(rows) {
  return (rows ?? [])
    .filter((r) => r && typeof r.text === 'string' && r.text.trim())
    .map((r) => ({ who: r.who, t: norm(r.text), raw: r.text }));
}

/**
 * 四道核对。返回 [{ kind, label, quote, why }]，空数组表示没挑出毛病。
 *
 * kind:
 *   quote-mine     引号里的原话，只有我说过（可能是他念给我、我记成他说了）
 *   claim-mine     转述他的那句，其实和我自己的原话高度重合（把我说的话记到他头上）
 *   claim-orphan   转述他的那句，在他这一段的原话里几乎找不到出处（最像今天的错）
 *
 * @param {string} head   要落账的人话（head 或 points 拼起来）
 * @param {Array}  rows   这一段的原话 [{ who: 'user'|'assistant'|'tool', text }]
 * @param {object} opts   { cat: 段的分类, max: 每道最多列几条 }
 */
export function speakerFlags(head, rows, opts = {}) {
  const { cat = '', max = 6, strict = false } = opts;
  const text = String(head ?? '');
  if (!text.trim()) return [];

  const list = rowsOf(rows);
  const flags = [];

  // 故事书/剧的段：引号里多是台词、转述多是剧情人物，前两道会全是误报。
  const isStory = cat === '故事书' || cat === '故事' || cat === '看剧';

  // ① 引号里的原话，只在我说过 → 可能是我念的，被我记成他说的。
  if (!isStory) {
    let n = 0;
    for (const m of text.matchAll(QUOTE_RE)) {
      if (n >= max) break;
      // 只查「他说『…』」这种转述 + 引号的形态。
      // head 里带引号的常常是术语、我自己说过的话、我在自我引用（「晚安」「补不出来的部分」），
      // 那些本来就该是我的话，全量扫是 10 条里 10 条误报（2026-12-06 实测第二轮）。
      const lead = text.slice(Math.max(0, m.index - 16), m.index);
      if (!LEAD_RE.test(lead)) continue;
      const q = norm(m[1]);
      if (q.length < 4) continue;
      // 代码、JSON、路径、英文缩写不算「原话」——head 里常有 {"url": "..."} 这类被误当成引号句。
      if (!/[\u4e00-\u9fa5]{2}/.test(m[1])) continue;
      if (/[{}<>:"/\\|=*`#]/.test(m[1])) continue;
      const hits = list.filter((r) => r.t.includes(q));
      if (!hits.length) continue; // 谁都没说过 → 是我引别处，不归这道
      if (hits.some((r) => r.who === 'user')) continue; // 他真说过
      flags.push({
        kind: 'quote-mine',
        label: '引号里的原话只有我说过',
        quote: m[1],
        why: '这句话在他这一段的原话里找不到，只在我的话里出现过',
      });
      n += 1;
    }
  }

  const mineGrams = list.filter((r) => r.who === 'assistant').map((r) => r.t);
  const hisGrams = list.filter((r) => r.who === 'user').map((r) => r.t);

  // ② 转述他那句，其实和我原话高度重合。
  {
    let n = 0;
    for (const m of text.matchAll(CLAIM_RE)) {
      if (n >= max) break;
      const piece = m[1].split(/[，,、]/)[0]?.trim() ?? '';
      if (piece.length < 5) continue;
      const g = grams(piece);
      const aiBest = Math.max(0, ...mineGrams.map((t) => cover(g, t)));
      const heBest = Math.max(0, ...hisGrams.map((t) => cover(g, t)));
      if (aiBest >= 0.8 && heBest < 0.6) {
        flags.push({
          kind: 'claim-mine',
          label: '转述的这句其实是我自己的话',
          quote: piece,
          why: `和我原话重合 ${(aiBest * 100).toFixed(0)}%，和他的只有 ${(heBest * 100).toFixed(0)}%`,
        });
        n += 1;
      }
    }
  }

  // ③ 转述他那句，在他原话里几乎没有出处——最像「凭记忆补了一句他的话」。
  //
  // 只在 strict 模式跑（sea_remember 落账时）。head 是概括写法，转述必然和原话用词
  // 不同、覆盖率天然低，放在 head 上全量扫是 42 条里 42 条误报（2026-12-06 实测）。
  if (strict) {
    let n = 0;
    for (const m of text.matchAll(REPORT_RE)) {
      if (n >= max) break;
      const piece = m[1].split(/[，,、]/)[0]?.trim() ?? '';
      if (piece.length < 8) continue; // 太短没法判断
      const g = grams(piece);
      const heBest = Math.max(0, ...hisGrams.map((t) => cover(g, t)));
      if (heBest < 0.1) {
        flags.push({
          kind: 'claim-orphan',
          label: '这句转述没有出处',
          quote: piece,
          why: `和他这一段原话的最高重合只有 ${(heBest * 100).toFixed(0)}%`,
        });
        n += 1;
      }
    }
  }

  return flags;
}

/** 把 flags 拼成给我自己看的一小段话。没毛病返回空串。 */
export function speakerNote(flags) {
  if (!flags.length) return '';
  const byKind = new Map();
  for (const f of flags) {
    if (!byKind.has(f.kind)) byKind.set(f.kind, []);
    byKind.get(f.kind).push(f);
  }
  const lines = ['【说话人核对】'];
  for (const [kind, arr] of byKind) {
    lines.push(`· ${arr[0].label}（${arr.length} 处）`);
    for (const f of arr.slice(0, 4)) lines.push(`    「${f.quote}」— ${f.why}`);
  }
  lines.push('这些只列出来、没有拦。看剧段里有台词会误报，自己判断。');
  return lines.join('\n');
}

/**
 * 按段的 sid/from/to 取原话，再核对。
 * 取不到原话时返回 null（不拦落账，只是没检查）。
 */
export function checkEpisode(ep, head, opts = {}, env) {
  if (!ep || !ep.sid) return null;
  const got = readOriginal(
    { cwd: opts.cwd, sid: ep.sid, from: ep.from, to: ep.to, limit: 400 },
    env,
  );
  if (!got.ok || !got.msgs.length) return null;
  return speakerFlags(head, got.msgs, { cat: ep.cat, max: opts.max ?? 6 });
}

/** 缩水检查：新 head 比旧的短太多，说明写崩了。搬自 companion-memory 的 note.mjs。 */
export function shrunkCheck(next, prev) {
  const a = String(next ?? '').trim();
  const b = String(prev ?? '').trim();
  if (!b || b.length < 20) return false;
  return a.length > 0 && a.length < b.length * 0.6;
}

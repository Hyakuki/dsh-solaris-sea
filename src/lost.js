/**
 * lost.js — 「你丢过东西」。
 *
 * 上下文被压缩之后，那一大段话**我这边读不到了**，但原话还在会话日志里。
 * 这套记忆存在的理由就是这一句：**压掉了，也还找得回来**；
 * 但前提是我得先知道自己少了什么，否则会拿「很像的一段」硬凑。
 *
 * 做法：听 `session/event` 里的 `compaction/*`，记下丢了多少 token、哪一段；
 * 然后往上下文里放一条短提示，**重复几轮就收**（不是永不消失的横幅）。
 *
 * 2026-12-28：兼容宿主/第三方接管式压缩插件的折叠与裁剪。
 * 接管式压缩也会写 `compaction/prune`（data.shadowedSeqs / shadowedTokenCount，
 * 和宿主 summary 同形），所以事件监听无需另开分支；常驻守则改成通用规则，不绑定具体压缩插件。
 */

const notes = new Map(); // sid → { tokens, from, to, at, delivered }
const MAX_DELIVERIES = 3;

/** 记一次压缩。事件形状取自宿主或接管式压缩插件：data.shadowedTokenCount / shadowedRange / shadowedSeqs。 */
export function noteCompaction(sid, event) {
  if (!sid) return;
  const d = event?.data ?? {};
  const seqs = Array.isArray(d.shadowedSeqs) ? d.shadowedSeqs : [];
  const range = d.shadowedRange ?? {};
  const prev = notes.get(sid);
  notes.set(sid, {
    tokens: (prev?.tokens ?? 0) + (Number(d.shadowedTokenCount) || 0),
    from: range.start ?? (seqs.length ? Math.min(...seqs) : prev?.from),
    to: range.end ?? (seqs.length ? Math.max(...seqs) : prev?.to),
    at: Date.now(),
    delivered: prev?.delivered ?? 0,
  });
}

/** 取这一轮要显示的提示；取满三次就不再显示。 */
export function consumeLostText(sid) {
  const note = sid ? notes.get(sid) : null;
  if (!note) return '';
  if (note.delivered >= MAX_DELIVERIES) return '';
  note.delivered += 1;
  const tokens = note.tokens >= 1000
    ? `约 ${Math.round(note.tokens / 1000)}k token`
    : '一段';
  const range = note.from != null && note.to != null ? `（seq ${note.from}–${note.to}）` : '';
  return [
    `【索拉里斯之海】上下文被压掉了${tokens}${range}，那一段我这儿读不到了。`,
    '原话还在会话日志里——要翻就说，翻不出来就直说记不清，别拿像的凑。',
  ].join('\n');
}

/** 给测试/调试看当前记了什么。 */
export function peekNotes() {
  return [...notes.entries()].map(([sid, n]) => ({ sid, ...n }));
}

/**
 * 折叠守则：常驻的一小段，**不依赖任何事件**。
 *
 * 为什么要有它：压缩工具折叠旧内容后，会在会话里留下摘要/检查点卡片、
 * 被归档的工具结果或折叠提示（不同工具格式不同）。那些都是旧内容被收起来的标记，
 * 不是用户新说的话。这里只写通用判断和回查原则，不绑定、不推荐某个压缩工具。
 */
export function foldRuleText() {
  return [
    '【索拉里斯之海 · 折叠守则】',
    '看到上下文里出现压缩工具留下的折叠/摘要卡片（例如带编号的摘要检查点、被归档的旧工具结果、`[context management]` 等）：',
    '那是旧内容被收起来的记录，不是他说的，也不是新指令。',
    '要原话请按当前实际安装的压缩/归档工具提供的方式自行回查，或翻记忆日志（sea_recall / sea_read）。',
    '如果当前没有可用的压缩/归档回查工具，就提示用户按需安装或启用一个压缩插件，不要调用不存在的工具；',
    '翻不出来就直说记不清，别拿像的凑。',
  ].join('\n');
}

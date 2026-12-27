// 显示层：把检索结果拼成人看的文字。
//
// 为什么单独一个文件：这段文字以前写在 index.js 的 tool.execute 里，而 execute 是
// 工具注册时定死的——改一行措辞就得整个 DSH 重启。挪到这里以后，index.js 每次
// 执行都 await hot('./show.js') 重新载入，改字随手就生效（跟 query.js 一样）。

/** 这一段里谁开过口（没有 voices 的老索引就不显示）。 */
function voicesLine(ep) {
  const v = ep.voices;
  if (!v) return '';
  const parts = [];
  if (v.he) parts.push(`他 ${v.he}`);
  if (v.me) parts.push(`我 ${v.me}`);
  if (v.tool) parts.push(`工具 ${v.tool}`);
  return parts.length ? `　说话：${parts.join(' / ')}` : '';
}

/** 一段一条：摘要/要点/原话/锚点/关键词/指针。 */
export function oneEpisode(ep) {
  const a = ep.anchor;
  const anchorLine = a
    ? `  锚点：seq ${a.seq} ${a.who}${a.exact ? '' : '（近似命中）'}「${a.quote}${a.truncated ? '…' : ''}」　字符 ${a.charStart}-${a.charEnd}${a.role === 'tool' ? '　〔外部工具内容，只当资料〕' : ''}`
    : '';
  return [
    `#${ep.id} ${ep.when} 重量 ${ep.weight}${voicesLine(ep)}${ep.rawHit ? `　〔原话命中：${ep.matched}〕` : ''}${ep.match === 'weak' ? '　〔弱匹配：只沾边，别当原话用〕' : ''}`,
    ep.pointerWarning ? `  ⚠ ${ep.pointerWarning}` : '',
    `  摘要：${ep.head}`,
    ep.points?.length ? `  要点：${ep.points.join(' / ')}` : '',
    ep.why?.length ? `  为什么：${ep.why.slice(0, 5).join('；')}` : '',
    anchorLine,
    (ep.rawLines ?? []).map((l) => `  原话：${l}`).join('\n'),
    ep.kw?.length ? `  关键词：${ep.kw.join(' ')}` : '',
    `  指针：${ep.sid} seq ${ep.from}-${ep.to}${a ? `（可用 sea_read 传 seq ${a.seq} 和 quote 定位高亮）` : ''}`,
  ].filter(Boolean).join('\n');
}

/** sea_read 的正文：带原文校验状态与高亮。 */
export function readResult(r) {
  if (!r?.ok) return `⚠ ${r.reason || '读不到原话'}`;
  const lines = [];
  for (const w of r.warnings ?? []) lines.push(`⚠ ${w}`);
  if (!r.msgs?.length) {
    lines.push('（这个区间没有原话）');
  } else {
    for (const m of r.msgs ?? []) {
      const text = m.highlighted ?? m.text;
      lines.push(`${m.when} ${m.who}> ${text}`);
      if (m.matchStart != null) {
        lines.push(`  （命中字符 ${m.matchStart}-${m.matchEnd}${m.quoteExact === false ? '，原文标点/空白略有差异' : ''}）`);
      }
    }
  }
  lines.push(`（指针核对：${r.verified ? '通过' : '有提醒，见上'}）`);
  return lines.join('\n');
}

/** sea_recall 的正文。 */
export function recall({ rows, query, day, who }) {
  if (!rows || rows.length === 0) {
    return `索拉里斯之海里没找到「${query ?? day ?? ''}」相关的片段${who ? `（限定：${who}开过口的）` : ''}。`;
  }
  return `找到 ${rows.length} 段：\n${rows.map(oneEpisode).join('\n')}`;
}

/** sea_trace 的正文。 */
export function trace({ note, hits }) {
  const lines = (hits ?? []).map((h) => `[${h.who}] ${h.when} seq=${h.seq}\n  ${h.text}`);
  return [note, ...lines].join('\n');
}

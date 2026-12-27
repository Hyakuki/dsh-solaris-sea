/**
 * dates.js — 约定 / 纪念日的日期口径。
 *
 * 原则：
 *   · 存进 manual.jsonl 的日期一律是绝对日期（YYYY-MM-DD）或每年重复的 MM-DD；
 *   · 「今天 / 明天 / 下周三 / 月底 / 12月31日」只在写入时解析一次，之后不再依赖当时说话的那天；
 *   · 不带年份的纪念日（MM-DD）按每年算；带年份的（YYYY-MM-DD）只在当年那两天（前一天和当天）出现。
 */

const pad = (n) => String(n).padStart(2, '0');

function localParts(now = Date.now()) {
  const d = new Date(now);
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

function utcDays(y, m, d) {
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function todayKey(now = Date.now()) {
  const { y, m, d } = localParts(now);
  return `${y}-${pad(m)}-${pad(d)}`;
}

function validYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 3000 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function ymdOf(y, m, d) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function addDays(ymd, delta) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return null;
  const t = utcDays(Number(m[1]), Number(m[2]), Number(m[3])) + Number(delta || 0);
  const d = new Date(t * 86400000);
  return ymdOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** 相差几天：b - a（按本地日历日算，不受夏令时/时分秒干扰）。 */
export function daysBetween(a, b) {
  const ma = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(a || ''));
  const mb = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b || ''));
  if (!ma || !mb) return null;
  return utcDays(+mb[1], +mb[2], +mb[3]) - utcDays(+ma[1], +ma[2], +ma[3]);
}

const WEEK = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

function parseInput(input, now) {
  const raw = String(input ?? '').trim();
  if (!raw) return { ok: false, error: '空日期' };
  const { y: Y, m: M, d: D } = localParts(now);
  const today = todayKey(now);

  // ISO 时间戳或 YYYY-MM-DD / YYYY/MM/DD
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(raw)
    || /^(\d{4})年(\d{1,2})月(\d{1,2})[日号]?$/.exec(raw);
  if (m) {
    const y = +m[1]; const mo = +m[2]; const d = +m[3];
    if (!validYmd(y, mo, d)) return { ok: false, error: `日期不存在：${raw}` };
    return { ok: true, kind: 'ymd', y, m: mo, d, value: ymdOf(y, mo, d) };
  }

  // 不带年份的 MM-DD / MM/DD
  m = /^(\d{1,2})[-/](\d{1,2})$/.exec(raw) || /^(\d{1,2})月(\d{1,2})[日号]?$/.exec(raw);
  if (m) {
    const mo = +m[1]; const d = +m[2];
    if (!validYmd(2000, mo, d)) return { ok: false, error: `日期不存在：${raw}` };
    return { ok: true, kind: 'md', m: mo, d, value: `${pad(mo)}-${pad(d)}` };
  }

  // 相对日期（只在写入时算一次，之后落成绝对日期）
  if (raw === '今天' || raw === '今日') return { ok: true, kind: 'ymd', y: Y, m: M, d: D, value: today };
  if (raw === '明天') return { ok: true, kind: 'ymd', y: Y, m: M, d: D, value: addDays(today, 1) };
  if (raw === '后天') return { ok: true, kind: 'ymd', y: Y, m: M, d: D, value: addDays(today, 2) };
  if (raw === '大后天') return { ok: true, kind: 'ymd', y: Y, m: M, d: D, value: addDays(today, 3) };
  if (raw === '昨天') return { ok: true, kind: 'ymd', y: Y, m: M, d: D, value: addDays(today, -1) };

  if (raw === '月底' || raw === '月末') {
    const last = new Date(Y, M, 0).getDate();
    return { ok: true, kind: 'ymd', y: Y, m: M, d: last, value: ymdOf(Y, M, last) };
  }
  m = /^下个?月(\d{1,2})[号日]$/.exec(raw);
  if (m) {
    const d = +m[1];
    const nm = M === 12 ? 1 : M + 1;
    const ny = M === 12 ? Y + 1 : Y;
    const last = new Date(ny, nm, 0).getDate();
    if (d < 1 || d > last) return { ok: false, error: `日期不存在：${raw}` };
    return { ok: true, kind: 'ymd', y: ny, m: nm, d, value: ymdOf(ny, nm, d) };
  }
  m = /^(下周|本周|这周)([一二三四五六日天])$/.exec(raw);
  if (m) {
    const base = new Date(Y, M - 1, D);
    const cur = (base.getDay() + 6) % 7; // 周一 = 0
    const mondayOffset = m[1] === '下周' ? 7 - cur : -cur;
    const target = addDays(today, mondayOffset + ((WEEK[m[2]] + 6) % 7));
    const tm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(target);
    return { ok: true, kind: 'ymd', y: +tm[1], m: +tm[2], d: +tm[3], value: target };
  }
  m = /^下周$/.exec(raw);
  if (m) {
    const base = new Date(Y, M - 1, D);
    const cur = (base.getDay() + 6) % 7;
    return { ok: true, kind: 'ymd', y: Y, m: M, d: D, value: addDays(today, 7 - cur) };
  }
  return { ok: false, error: `看不懂的日期：${raw}（用 YYYY-MM-DD、MM-DD 或 今天/明天/下周三/月底）` };
}

/** 约定到期日：必须落到具体某一天。 */
export function parseDue(input, now = Date.now()) {
  const r = parseInput(input, now);
  if (!r.ok) return r;
  const today = todayKey(now);
  if (r.kind === 'ymd') return { ok: true, value: r.value };
  // 只写了月日：默认今年；如果已经过去大半年，就按明年的算
  const { y: Y } = localParts(now);
  let cand = ymdOf(Y, r.m, r.d);
  if (daysBetween(cand, today) != null && daysBetween(cand, today) > 180) cand = ymdOf(Y + 1, r.m, r.d);
  return { ok: true, value: cand };
}

/** 纪念日：MM-DD 表示每年重复，YYYY-MM-DD 表示只在那一年。 */
export function parseAnniversary(input, now = Date.now()) {
  const r = parseInput(input, now);
  if (!r.ok) return r;
  if (r.kind === 'md') return { ok: true, value: r.value };
  return { ok: true, value: r.value };
}

/** 从正文里捞一个日期（给「约定：下周三一起看电影」这种自然说法兜底）。 */
export function extractDateFromText(text, mode = 'due', now = Date.now()) {
  const raw = String(text ?? '');
  const m = /(\d{4}年\d{1,2}月\d{1,2}[日号]?|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|今天|明天|后天|大后天|昨天|下周[一二三四五六日天]|下个?月\d{1,2}[号日]|月底|月末|\d{1,2}月\d{1,2}[日号]?)/.exec(raw);
  if (!m) return null;
  const parsed = mode === 'anniversary' ? parseAnniversary(m[1], now) : parseDue(m[1], now);
  return parsed.ok ? parsed.value : null;
}

/** 约定离到期还有几天。返回 null 表示日期坏了。 */
export function promiseDueInfo(due, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(due || ''))) return null;
  const today = todayKey(now);
  const days = daysBetween(today, due);
  if (days == null) return null;
  let label;
  if (days === 0) label = '今天到期';
  else if (days === 1) label = '明天到期';
  else if (days > 1) label = `${days} 天后到期`;
  else if (days === -1) label = '昨天到期';
  else label = `已逾期 ${-days} 天`;
  return { days, label, overdue: days < 0 };
}

/** 纪念日今天/明天是否命中。返回 {label} 或 null。 */
export function anniversaryInfo(dateSpec, now = Date.now()) {
  const spec = String(dateSpec || '');
  if (!spec) return null;
  const today = todayKey(now);
  let target = null;
  const md = /^(\d{2})-(\d{2})$/.exec(spec);
  if (md) {
    const { y } = localParts(now);
    target = ymdOf(y, +md[1], +md[2]);
    if (!validYmd(y, +md[1], +md[2])) return null;
    const diff = daysBetween(today, target);
    if (diff < 0) {
      const ny = y + 1;
      const next = ymdOf(ny, +md[1], +md[2]);
      const nd = daysBetween(today, next);
      if (nd === 1) return { label: '明天' };
      if (nd === 0) return { label: '今天' };
      return null;
    }
    if (diff > 1) return null;
    return { label: diff === 0 ? '今天' : '明天' };
  }
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(spec);
  if (ymd) {
    if (!validYmd(+ymd[1], +ymd[2], +ymd[3])) return null;
    const diff = daysBetween(today, spec);
    if (diff === 0) return { label: '今天' };
    if (diff === 1) return { label: '明天' };
    return null;
  }
  return null;
}
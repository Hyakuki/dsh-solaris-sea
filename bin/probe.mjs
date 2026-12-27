// 看一条会话现在的段序列，找断层
// 用法：node bin/probe.mjs [--cwd <工作区>] [--sid <会话 id 或前缀>]
import fs from 'node:fs';
import path from 'node:path';
import { seaDir } from '../src/store.js';

const argv = process.argv.slice(2);
function argOf(name) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : '';
}
const cwd = argOf('cwd') || process.env.SEA_CWD || process.cwd();
const dir = seaDir(cwd);
const indexFile = path.join(dir, 'index.jsonl');
if (!fs.existsSync(indexFile)) {
  console.error(`没有索引：${indexFile}（用 --cwd 指定工作区）`);
  process.exit(1);
}
const eps = fs.readFileSync(indexFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const needle = argOf('sid');
const sid = needle ? (eps.find(e => e.sid === needle)?.sid || eps.find(e => e.sid.startsWith(needle))?.sid || needle) : eps[0]?.sid;
if (!sid) {
  console.error('索引里没有会话。');
  process.exit(1);
}
const list = eps.filter(e => e.sid === sid).sort((a, b) => a.from - b.from);
console.log(`${sid.slice(9, 21)} 共 ${list.length} 段`);
console.log(list.map(e => `${e.from}-${e.to}`).join('  '));
const gaps = [];
for (let i = 1; i < list.length; i++) {
  const gap = list[i].from - list[i - 1].to;
  if (gap > 40) gaps.push(`${list[i - 1].to} → ${list[i].from}（空 ${gap}）`);
}
console.log('\n断层:', gaps.length ? gaps.join(' ; ') : '无');

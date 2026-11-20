// 给手动记忆加「用途层 / 从哪天起 / 最后确认」三个字段。
// 默认只报告，加 --write 才落盘（先备份）。
// 私人层映射放在忽略文件 layer-map.local.json（{"layer": {...}, "mutable": [...], "cwd": "..."}）；
// 数据目录默认按工作区 cwd 推算，也可用 --cwd / --file / SEA_CWD 指定。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seaDir } from "../src/store.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function opt(name, def) {
  const i = args.indexOf("--" + name);
  if (i < 0) return def;
  const v = args[i + 1];
  return !v || v.startsWith("--") ? "true" : v;
}
const write = opt("write", "") === "true";
const mapFile = opt("map", path.join(HERE, "..", "layer-map.local.json"));
let localCfg = {};
try {
  localCfg = JSON.parse(fs.readFileSync(mapFile, "utf8"));
} catch {
  console.error(`（没有读到层映射文件 ${path.basename(mapFile)}；所有条目会先按 knowledge 处理。可用 --map 指定。）`);
}

// 用途层：identity 身份 / life 生活 / event 事件 / knowledge 知识 / story 故事
const LAYER = localCfg.layer || {};
// 喜好习惯看法 = true；身份层里「不该动的」= false
const MUTABLE_KEYS = new Set(localCfg.mutable || []);

const cwd = opt("cwd", process.env.SEA_CWD || localCfg.cwd || process.cwd());
const file = opt("file", path.join(seaDir(cwd), "manual.jsonl"));
if (!fs.existsSync(file)) {
  console.error(`找不到手动记忆文件：${file}（用 --cwd 指定工作区，或 --file 指定文件）`);
  process.exit(1);
}
const rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(JSON.parse);

const missKey = [];
const byLayer = {};
for (const r of rows) {
  const layer = LAYER[r.key];
  if (!layer) { missKey.push(r.key); continue; }
  byLayer[layer] = (byLayer[layer] || 0) + 1;
}

console.log(`共 ${rows.length} 条`);
for (const k of ["identity", "life", "event", "knowledge", "story"]) {
  console.log(`  ${k}: ${byLayer[k] || 0}`);
}
if (missKey.length) {
  console.log(`没归到层 ${missKey.length} 条：`);
  for (const k of [...new Set(missKey)]) console.log("  " + k);
}

// --show <layer>：只把某一层的 key 摊出来（给他过身份层用）
const showIdx = process.argv.indexOf("--show");
if (showIdx > -1) {
  const want = process.argv[showIdx + 1];
  for (const r of rows) {
    if ((LAYER[r.key] || "knowledge") === want) {
      console.log(`w${r.weight || 1}  ${MUTABLE_KEYS.has(r.key) ? "[可变] " : ""}${r.key}`);
    }
  }
  process.exit(0);
}

if (write) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.copyFileSync(file, `${file}.bak-${stamp}`);
  const out = rows.map((r) => {
    const layer = LAYER[r.key] || "knowledge";
    const day = new Date(r.at).toISOString().slice(0, 10);
    return {
      ...r,
      layer,
      mutable: MUTABLE_KEYS.has(r.key),
      since: r.since || day,
      checked: r.checked || day,
      src: r.src || "",
    };
  });
  fs.writeFileSync(file, out.map((o) => JSON.stringify(o)).join("\n") + "\n", "utf8");
  console.log(`已写回，备份 ${path.basename(file)}.bak-${stamp}`);
} else {
  console.log("（只是报告，没有写。加 --write 才落盘。）");
}

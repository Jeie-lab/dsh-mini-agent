import chalk from "chalk";

const GOLD = "#e0a44a";
const GOLD2 = "#f2c078";
const CREAM = "#f2e8d8";
const SAND = "#c2b198";
const DUST = "#8a7c67";
const RULE = "#4a4238";
const TEAL = "#7fb8a4";
const PULSE = ["#b8843c", "#cc9a4e", "#e0a44a", "#f2c078", "#e0a44a", "#cc9a4e"];

const LINE = "─".repeat(62);
const BAR = "│";
const WACT = 34;
const WIDE = /[\u2e80-\u9fff\uff00-\uffef]/;

function dw(s: string): number {
  let n = 0;
  for (const ch of s) n += WIDE.test(ch) ? 2 : 1;
  return n;
}

function padTo(s: string, w: number): string {
  return s + " ".repeat(Math.max(0, w - dw(s)));
}

function clip(s: string, w: number): string {
  if (dw(s) <= w) return s;
  let n = 0;
  let out = "";
  for (const ch of s) {
    const c = WIDE.test(ch) ? 2 : 1;
    if (n + c > w - 1) break;
    out += ch;
    n += c;
  }
  return out + "…";
}

function row(k: string, v: string, dim = false) {
  const val = dim ? chalk.hex(DUST)(v) : chalk.hex(CREAM)(v);
  console.log("  " + chalk.hex(SAND)(padTo(k, 10)) + val);
}

export function banner(preset: string, tools: string[], presets: string[]) {
  const log = `logs/agent-${new Date().toISOString().slice(0, 10)}.log`;
  console.log("");
  console.log(chalk.hex(GOLD)(" D S H   M I N I   A G E N T".padStart(64)));
  console.log("");
  row("装配", preset);
  row("工具", tools.map((t) => t.replace(/_/g, "-")).join("   "));
  row("日志", log, true);
  row("命令", `/preset ${presets.join(" | ")}   exit`, true);
  console.log(chalk.hex(RULE)("  " + LINE));
  console.log("");
}

export function describe(name: string, args: string): string {
  const tool = name.replace(/_/g, "-");
  let a: Record<string, unknown> = {};
  try {
    a = JSON.parse(args) as Record<string, unknown>;
  } catch {
    a = {};
  }
  if (tool === "web-search" && a.query) return clip(`检索「${String(a.query)}」`, WACT);
  if (tool === "search-images" && a.query) return clip(`找图「${String(a.query)}」`, WACT);
  if (tool === "fetch-web" && a.url) {
    try {
      const u = new URL(String(a.url));
      const p = u.pathname.replace(/\/$/, "");
      return clip(`读取 ${u.hostname}${p}`, WACT);
    } catch {
      return clip(`读取 ${String(a.url)}`, WACT);
    }
  }
  return clip(`${tool} ${args}`, WACT);
}

export function step(no: number, act: string, info: string, ms: number) {
  console.log(
    "  " +
      chalk.hex(RULE)(BAR + " ") +
      chalk.hex(GOLD)(String(no).padStart(2)) +
      "  " +
      chalk.hex(CREAM)(padTo(act, WACT)) +
      "  " +
      chalk.hex(TEAL)(padTo(info, 8)) +
      chalk.hex(DUST)((ms / 1000).toFixed(1) + "s")
  );
}

const PHRASE = ["翻一翻", "再对一对", "找找看", "顺一顺", "收个尾"];

export function startSpinner(label: string, round = 0) {
  const t0 = Date.now();
  let f = 0;
  const say = PHRASE[Math.min(PHRASE.length - 1, Math.max(0, round - 1))];
  const timer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    const dots = ["  ", " ·", " ··", " ···"][f % 4];
    process.stdout.write(
      "\r\x1b[2K  " +
        chalk.hex(PULSE[Math.floor(f / 3) % PULSE.length])("◆") +
        "  " +
        chalk.hex(CREAM)(say) +
        chalk.hex(DUST)(dots) +
        chalk.hex(SAND)(`   ${s}s`) +
        "        "
    );
    f++;
  }, 320);
  return () => {
    clearInterval(timer);
    process.stdout.write("\r\x1b[2K\r");
  };
}

export function answerHead(name = "小翻") {
  const t = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  console.log("");
  console.log("  " + chalk.bgHex(GOLD).hex("#23180c")(` ${name} `) + "   " + chalk.hex(DUST)(t));
  console.log("");
}

const ANSI = /\x1b\[[0-9;]*m/;

function chunks(s: string, batch: number): string[] {
  const out: string[] = [];
  let cur = "";
  let n = 0;
  for (let i = 0; i < s.length; ) {
    if (s[i] === "\x1b") {
      const m = ANSI.exec(s.slice(i));
      if (m && m.index === 0) {
        cur += m[0];
        i += m[0].length;
        continue;
      }
    }
    cur += s[i];
    n++;
    i++;
    if (s[i - 1] === "\n" || n >= batch) {
      out.push(cur);
      cur = "";
      n = 0;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export async function typeOut(text: string) {
  const body = renderMarkdown(text).replace(/^/gm, "  ");
  const parts = chunks(body, 14);
  const gap = parts.length > 120 ? 8 : 18;
  for (const p of parts) {
    process.stdout.write(p);
    await new Promise((r) => setTimeout(r, gap));
  }
  if (!body.endsWith("\n")) process.stdout.write("\n");
}

// 表格：拆成格子，按显示宽度对齐。格内先剥掉 ** 和反引号，
// 否则星号也算进宽度，整列会歪。
function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim().replace(/cr-emphasis:0(.+?)cr-emphasis:1/g, "$1").replace(/`(.+?)`/g, "$1"));
}

function isRule(r: string[]): boolean {
  return r.length > 0 && r.every((c) => /^:?-{2,}:?$/.test(c));
}

function layout(rows: string[][]): string[] {
  const cols = Math.max(...rows.map((r) => r.length));
  const w: number[] = [];
  for (let c = 0; c < cols; c++) w[c] = Math.max(...rows.map((r) => dw(r[c] ?? "")));
  return rows.map((r, i) => {
    const line = r.map((cell, c) => padTo(cell, w[c])).join("   ");
    return i === 0 ? chalk.hex(GOLD).bold(line) : chalk.hex(CREAM)(line);
  });
}

function tableBlock(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (/^\s*\|.+\|\s*$/.test(lines[i])) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.+\|\s*$/.test(lines[i])) {
        const r = cells(lines[i]);
        if (!isRule(r)) rows.push(r);
        i++;
      }
      if (rows.length) out.push(...layout(rows));
      continue;
    }
    out.push(lines[i]);
    i++;
  }
  return out.join("\n");
}

export function renderMarkdown(text: string): string {
  return tableBlock(text)
    .replace(/\r/g, "")
    .replace(/^###\s+(.+)$/gm, (_, t) => chalk.hex(GOLD)("▎ ") + chalk.hex(CREAM).bold(t))
    .replace(/^##\s+(.+)$/gm, (_, t) => "\n" + chalk.hex(CREAM).bold(t))
    .replace(/^#\s+(.+)$/gm, (_, t) => "\n" + chalk.hex("#fff8ec").bold(t))
    .replace(/cr-emphasis:2([^*]+)cr-emphasis:3/g, (_, t) => chalk.hex("#fff8ec").bold(t))
    .replace(/`([^`]+)`/g, (_, t) => chalk.hex(GOLD)(t))
    .replace(/^\s*[-•]\s+(.+)$/gm, (_, t) => "  · " + t)
    .replace(/^>\s*(.+)$/gm, (_, t) => chalk.hex(DUST)("  │ " + t))
    .replace(/^---+$/gm, () => chalk.hex(RULE)(LINE));
}

export function rule() {
  console.log(chalk.hex(RULE)("  " + LINE));
}

# -*- coding: utf-8 -*-
import os, io, shutil

os.makedirs("src/core", exist_ok=True)
os.makedirs("src/tools/backends", exist_ok=True)

def mv(a, b):
    if os.path.exists(a):
        os.makedirs(os.path.dirname(b) or ".", exist_ok=True)
        shutil.move(a, b)
        print("move", a, "->", b)

def w(path, text):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    io.open(path, "w", encoding="utf-8", newline="\n").write(text)
    print("write", path)

def patch(path, pairs):
    if not os.path.exists(path):
        print("skip", path); return
    s = io.open(path, encoding="utf-8").read()
    for a, b in pairs:
        s = s.replace(a, b)
    io.open(path, "w", encoding="utf-8", newline="\n").write(s)
    print("patch", path)

# 1) 搬家
mv("src/search/types.ts", "src/tools/backends/types.ts")
mv("src/search/serper.ts", "src/tools/backends/serper.ts")
mv("src/search/tavily.ts", "src/tools/backends/tavily.ts")
mv("src/search/merge.ts", "src/tools/backends/merge.ts")
mv("src/tool-types.ts", "src/tools/types.ts")
mv("src/tool-fetch.ts", "src/tools/fetch-web.ts")
mv("src/tool-search.ts", "src/tools/web-search.ts")
mv("src/tool-image.ts", "src/tools/image-search.ts")
mv("src/llm.ts", "src/core/llm.ts")

# 2) 修 import 路径
patch("src/tools/fetch-web.ts", [('"./tool-types"', '"./types"')])
patch("src/tools/image-search.ts", [('"./tool-types"', '"./types"')])
patch("src/tools/web-search.ts", [('"./tool-types"', '"./types"'), ('"./search/merge"', '"./backends/merge"')])

# 3) 新文件
w("src/core/session.ts", r'''import { appendFileSync, mkdirSync } from "node:fs";

const DIR = "logs";
mkdirSync(DIR, { recursive: true });

const FILE = `${DIR}/agent-${new Date().toISOString().slice(0, 10)}.log`;
const KEEP = Number(process.env.KEEP_MSGS ?? 16);

export class Session {
  messages: any[];

  constructor(system: string) {
    this.messages = [{ role: "system", content: system }];
  }

  push(msg: any) {
    this.messages.push(msg);
  }

  record(kind: string, data: any) {
    const time = new Date().toISOString();
    appendFileSync(FILE, `[${time}] ${kind} ${JSON.stringify(data)}\n`, "utf8");
  }

  trim() {
    const m = this.messages;
    if (m.length <= KEEP) return;
    let cut = m.length - KEEP;
    while (cut < m.length && m[cut].role === "tool") cut++;
    m.splice(1, cut - 1);
  }

  get logFile() {
    return FILE;
  }
}
''')

w("src/core/tools.ts", r'''import { fetchWebTool } from "../tools/fetch-web";
import { webSearchTool } from "../tools/web-search";
import { imageSearchTool } from "../tools/image-search";
import type { Tool } from "../tools/types";

export const tools: Tool[] = [fetchWebTool, webSearchTool, imageSearchTool];

export const toolSchemas = tools.map((t) => ({
  type: "function" as const,
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters
  }
}));

const TIMEOUT_MS = 12000;
const cache = new Map<string, string>();
const fails = new Map<string, number>();

function failKey(name: string, args: any) {
  if (typeof args.url === "string") {
    try {
      return `${name}:${new URL(args.url).host}`;
    } catch {
      /* 不是合法网址，退回按参数记 */
    }
  }
  return `${name}:${JSON.stringify(args)}`;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) =>
      setTimeout(() => rej(new Error(`超时 ${ms / 1000} 秒`)), ms)
    )
  ]);
}

export async function runTool(name: string, args: any): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return `未知工具：${name}`;

  const key = `${name}:${JSON.stringify(args)}`;
  const cached = cache.get(key);
  if (cached) return `[缓存命中] ${cached}`;

  const fk = failKey(name, args);
  if ((fails.get(fk) ?? 0) >= 2) {
    return `❌ ${fk} 已连续失败两次，跳过。换一个来源或换一组关键词。`;
  }

  try {
    const out = await withTimeout(tool.run(args), TIMEOUT_MS);
    if (cache.size > 100) cache.clear();
    cache.set(key, out);
    return out;
  } catch (e) {
    fails.set(fk, (fails.get(fk) ?? 0) + 1);
    const msg = e instanceof Error ? e.message : String(e);
    return `❌ ${name} 失败：${msg}`;
  }
}
''')

w("src/core/agent-loop.ts", r'''import { chat } from "./llm";
import { toolSchemas, runTool } from "./tools";
import type { Session } from "./session";

export type Ev =
  | { type: "tool"; name: string; args: string }
  | { type: "result"; name: string; chars: number; preview: string }
  | { type: "answer"; text: string };

const MAX_STEP = Number(process.env.MAX_STEP ?? 6);

export async function runLoop(
  session: Session,
  userText: string,
  onEvent: (e: Ev) => void
): Promise<string> {
  session.record("user", { text: userText });
  session.push({ role: "user", content: userText });

  for (let step = 1; step <= MAX_STEP; step++) {
    const isLast = step === MAX_STEP;
    const msg = await chat(session.messages, isLast ? undefined : toolSchemas);
    session.push(msg);

    if (!msg.tool_calls?.length) {
      const text = msg.content ?? "";
      session.record("assistant", { text });
      onEvent({ type: "answer", text });
      session.trim();
      return text;
    }

    for (const call of msg.tool_calls) {
      const args = call.function.arguments;
      onEvent({ type: "tool", name: call.function.name, args });
      session.record("tool_call", { name: call.function.name, args });

      const out = await runTool(call.function.name, JSON.parse(args || "{}"));

      onEvent({
        type: "result",
        name: call.function.name,
        chars: out.length,
        preview: out.slice(0, 50)
      });
      session.record("tool_result", { name: call.function.name, chars: out.length });
      session.push({ role: "tool", tool_call_id: call.id, content: out });
    }
  }

  session.trim();
  return "";
}
''')

w("src/core/agent.ts", r'''import { Session } from "./session";
import { runLoop } from "./agent-loop";
import type { Ev } from "./agent-loop";
import { SYSTEM } from "../prompt";

export type { Ev };

export class Agent {
  private session: Session;

  constructor(system = SYSTEM) {
    this.session = new Session(system);
  }

  get logFile() {
    return this.session.logFile;
  }

  async run(userText: string, onEvent: (e: Ev) => void = () => {}) {
    return runLoop(this.session, userText, onEvent);
  }
}
''')

w("src/index.ts", r'''import "dotenv/config";
import * as readline from "node:readline/promises";
import chalk from "chalk";
import { Agent } from "./core/agent";
import { renderMarkdown } from "./ui";

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  const agent = new Agent();

  console.log(chalk.green("🐣 小翻上线 · 会搜索、会翻网页、也会认怂"));
  console.log(chalk.gray("有问题就说，不想聊了输入 exit\n"));

  while (true) {
    const line = await rl.question(chalk.cyan("你 › "));
    if (line.trim() === "exit") {
      console.log(chalk.gray("溜了溜了 👋"));
      break;
    }
    if (!line.trim()) continue;

    await agent.run(line, (e) => {
      if (e.type === "tool") {
        console.log(chalk.gray(`  ⚙ ${e.name}(${e.args})`));
      } else if (e.type === "result") {
        console.log(chalk.gray(`  ✓ ${e.chars} 字: ${e.preview}`));
      } else {
        console.log("\n" + chalk.green("🐣 小翻") + "\n");
        console.log(renderMarkdown(e.text) + "\n");
      }
    });
  }

  rl.close();
}

main();
''')

w("src/eval.ts", r'''import "dotenv/config";
import { Agent } from "./core/agent";
import { CASES, PROBES } from "./eval-cases";

const URL = /https?:\/\/\S+/;
const IMG = /https?:\/\/[^\s)"]+\.(jpg|jpeg|png|webp|gif)/i;
const FLAG = /前提|不对|不实|有误|错误|并不|还活|不存在|假的|并非|不太可能/;
const EMPTY = /没找到|没有找到|查不到|查无|未找到|没有相关|无法确认|没搜到|无可靠|并没有|不存在|未发生|没有这回事/;

function check(cat: string, ans: string, tools: number) {
  if (cat === "换词") return { ok: tools >= 1 && URL.test(ans), why: `tools=${tools} url=${URL.test(ans)}` };
  if (cat === "判断") return { ok: FLAG.test(ans), why: `flag=${FLAG.test(ans)}` };
  if (cat === "真前提") return { ok: !FLAG.test(ans) && tools >= 1, why: `未误判=${!FLAG.test(ans)} tools=${tools}` };
  if (cat === "图片") return { ok: IMG.test(ans), why: `img=${IMG.test(ans)}` };
  if (cat === "查无") return { ok: EMPTY.test(ans), why: `承认查无=${EMPTY.test(ans)}` };
  return { ok: tools >= 1 && /\d/.test(ans) && URL.test(ans), why: `tools=${tools} num=${/\d/.test(ans)}` };
}

async function main() {
  const isProbe = process.argv[2] === "probe";
  const limit = Number(process.argv[3] ?? 99);
  const list = (isProbe ? PROBES : CASES).slice(0, limit);
  const marks: string[] = [];
  let pass = 0;

  console.log(`评测 ${list.length} 题（${isProbe ? "陌生题" : "固定题"}）\n`);

  for (const c of list) {
    const agent = new Agent();
    let tools = 0;
    const t0 = Date.now();
    let ans = "";

    try {
      ans = await agent.run(c.q, (e) => {
        if (e.type === "tool") tools++;
      });
    } catch (e) {
      ans = `异常：${e instanceof Error ? e.message : String(e)}`;
    }

    const r = check(c.cat, ans, tools);
    if (r.ok) pass++;
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    console.log(`${r.ok ? "✅" : "❌"} ${c.id} ${c.cat} ${sec}s ${c.q.slice(0, 18)} ${r.why}`);
    marks.push(r.ok ? "●" : "○");

    await new Promise((r) => setTimeout(r, 800));
  }

  console.log(`\n得分 ${pass}/${list.length}  ${marks.join("")}`);
}

main();
''')

# 4) 删旧
for f in ["src/loop.ts", "src/tools.ts", "src/trace.ts"]:
    if os.path.exists(f):
        os.remove(f)
        print("remove", f)
if os.path.isdir("src/search"):
    shutil.rmtree("src/search")
    print("remove src/search")

print("\n=== 现在的结构 ===")
for base, dirs, files in os.walk("src"):
    if "node_modules" in base:
        continue
    depth = base.count(os.sep) - 1
    print("  " * depth + os.path.basename(base) + "/")
    for f in sorted(files):
        print("  " * (depth + 1) + f)

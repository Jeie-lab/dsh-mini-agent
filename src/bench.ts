import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { configure } from "./core/llm";
import { Agent } from "./core/agent";
import { readImageTool } from "./tools/read-image";

const PROBE = path.join(process.env.HOME ?? "/root", "agent-core", "probe.txt");

function flag(name: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] ?? "" : "";
}

function safeJson(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

// 遇到图片就在这一层直接 OCR，把文字写进题目里。
// 不靠模型自己想起来调工具——它上一轮一次都没调。
async function annotate(p: string): Promise<{ text: string; ocrFailed: boolean }> {
  let out = "";
  let i = 0;
  let n = 0;
  let ocrFailed = false;
  while (true) {
    const a = p.indexOf("![", i);
    if (a < 0) {
      out += p.slice(i);
      break;
    }
    const b = p.indexOf("](", a);
    if (b < 0) {
      out += p.slice(i);
      break;
    }
    const c = p.indexOf(")", b);
    if (c < 0) {
      out += p.slice(i);
      break;
    }
    const url = p.slice(b + 2, c);
    n++;
    out += p.slice(i, a);

    let text = "";
    try {
      text = await readImageTool.run({ url });
    } catch (e) {
      ocrFailed = true;
      text = `（自动 OCR 没有识别出文字：${e instanceof Error ? e.message : String(e)}。本机只有文字识别（OCR）能力，没有视觉理解能力，无法从像素判断画面内容；用 run_python 解析图片字节只能拿到编码/像素数据，得不到图意，也不要再调用 read_image 重试。如果题目依赖图中信息、又没有其他文字线索，请如实说明看不了图，不要编造。）`;
    }
    out += `\n[图片附件 ${n} 的识别结果，已自动 OCR，不必再用 fetch_web 去抓这个地址]\n${text}\n`;
    i = c + 1;
  }
  return { text: out, ocrFailed };
}

// 交卷前清一遍：单独成行的网址、以「来源/参考」开头的说明，对判分是噪声。
// 只删这两类行，正文一个字不动。
function tidy(text: string): string {
  const keep = text
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => !/^\s*[-*]?\s*https?:\/\/\S+\s*$/.test(l))
    .filter((l) => !/^\s*[-*]?\s*(来源|参考|出处|链接)\s*[:：]/.test(l));
  return keep.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function probe(baseurl: string, key: string, pics: number) {
  const lines: string[] = [];
  lines.push(`=== ${new Date().toISOString()} ===`);
  lines.push(`baseurl=${baseurl}`);
  lines.push(`key=${key.slice(0, 6)}…${key.slice(-4)} len=${key.length}`);
  lines.push(`images=${pics}`);
  appendFileSync(PROBE, lines.join("\n") + "\n", "utf8");
}

async function main() {
  const baseurl = flag("--baseurl");
  const key = flag("--key");
  const prompt = flag("prompt");

  if (!prompt) {
    console.error("缺少 prompt 参数");
    process.exit(2);
  }

  const ann = await annotate(prompt);
  const body = ann.text;
  // 图片 OCR 不出字时，题面已经让模型如实说明看不了图；这种题就别再强制换路重查，白耗时间。
  process.env.OCR_EMPTY = ann.ocrFailed ? "1" : "0";
  await probe(baseurl, key, (body.match(/图片附件/g) ?? []).length);

  configure({ baseURL: baseurl, apiKey: key, model: process.env.MODEL ?? "deepseek-v4.1-flash" });

  const rows: any[] = [];
  let seq = 0;
  const add = (o: any) => {
    const r = { seq: seq++, turn: 1, time: Date.now(), ...o };
    rows.push(r);
    return r;
  };
  // 同轮工具并行执行，结果回来时顺序不定：按 call id 找回对应的 tool 行，不再从后往前猜
  const toolRow = new Map<string, any>();

  add({ role: "user", content: body });

  const agent = new Agent(process.env.PRESET ?? "bench");

  const answer = await agent.run(body, (e) => {
    if (e.type === "tool") {
      add({ role: "assistant", content: "" });
      const row = add({
        role: "tool",
        name: e.name,
        arguments: safeJson(e.args),
        result: ""
      });
      if (e.callId) toolRow.set(e.callId, row);
    } else if (e.type === "retry") {
      // 系统把「查不到」的初稿退回、让它换路重查：初稿和提醒都是模型真实看到的，记进 trace
      add({ role: "assistant", content: e.text });
      add({ role: "user", content: e.ask });
    } else if (e.type === "reminder") {
      add({ role: "user", content: e.text });
    } else if (e.type === "result") {
      const text = (e.text || e.preview || `${e.chars} 字`).slice(0, 2000);
      const hit = e.callId ? toolRow.get(e.callId) : null;
      if (hit) {
        hit.result = text;
      } else {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].role === "tool" && !rows[i].result) {
            rows[i].result = text;
            break;
          }
        }
      }
    }
  });

  add({ role: "assistant", content: answer });

  const tracePath = path.join(process.cwd(), "bench_trace.jsonl");
  writeFileSync(tracePath, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const result = {
    answer: tidy(answer) || "（这道题没有产出答案）",
    outputs: [],
    trace: tracePath
  };

  process.stdout.write(`<hb_result>\n${JSON.stringify(result)}\n</hb_result>\n`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("运行失败：", e instanceof Error ? e.message : String(e));
    process.exit(1);
  });

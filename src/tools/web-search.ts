import type { Tool } from "./types";
import { searchAllMulti } from "./backends/merge";
import { chat } from "../core/llm";

// 搜索词对措辞很敏感：同义改写、压短、补载体词，往往能多搜出几条不同的网页。
// 用同一个模型顺手改写 2 条变体，再并发搜，结果合池去重（详见 merge.ts）。
// 单题预算 180 秒：改写最多等 5 秒，3 路并发搜，整体仍压在几秒内；FANOUT=0 可关。
const FANOUT = process.env.FANOUT !== "0";

const REWRITE =
  "把下面这组搜索词改写成 2 条不同的搜索词，用来多搜出一些网页：" +
  "第一条更短，只留核心实体、数字和时间，去掉修饰词；" +
  "第二条换一种常见说法（口语换书面、长句压短、或补一个原文标题里可能出现的词），" +
  "但不要只是在原词后面加后缀。原名、数字、日期必须原样保留，不要编造新信息，不要解释。" +
  "每行只写一条，共两行，不要编号。";

function bigrams(s: string): Set<string> {
  const t = s.toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]/g, "");
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

function sharesWord(a: string, b: string): boolean {
  const g = bigrams(a);
  for (const x of bigrams(b)) if (g.has(x)) return true;
  return false;
}

async function variants(q: string): Promise<string[]> {
  if (!FANOUT || q.length > 80) return [];
  try {
    const msg: any = await Promise.race([
      // 不设 max_tokens：这个端点带推理，额度给小了 content 会是空的
      chat([
        { role: "system", content: REWRITE },
        { role: "user", content: q }
      ]),
      new Promise((_, rej) => setTimeout(() => rej(new Error("改写超时")), 8000))
    ]);
    const out: string[] = [];
    for (const raw of String(msg?.content ?? "").split(/\r?\n/)) {
      const v = raw.replace(/^\s*(?:[-*•]|\d+[.、)）])\s*/, "").replace(/^["“「]|["”」]$/g, "").trim();
      if (!v || v.length < 2 || v.length > 60) continue;
      if (v === q || out.includes(v)) continue;
      if (!sharesWord(q, v)) continue;
      out.push(v);
      if (out.length >= 2) break;
    }
    return out;
  } catch {
    return [];
  }
}

export const webSearchTool: Tool = {
  name: "web_search",
  description:
    "联网搜索。用户问最新消息、问某件事是不是真的、问陌生的名词或人物、需要外部资料才能回答时用。同时查两个后端，且会自动把关键词改写成两条变体一起搜，合并去重后返回最相关的 5 条（标题 + 摘要 + 链接），不含全文",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "搜索关键词" }
    },
    required: ["query"]
  },
  timeoutMs: 25000,
  async run(args) {
    const q = String(args.query ?? "").trim();
    const vs = await variants(q);
    return await searchAllMulti([q, ...vs], 5);
  }
};

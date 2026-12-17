import { runTool } from "./tools";
import { readPage } from "../tools/fetch-web";

// 模型第一次开口之前，先由代码做一轮「多方向检索 + 抓原文」：
// 题面 → 3 组检索词（原句 / 去标点 / 去虚词）→ 并发搜 → 取高相关页面并发抓正文
// → 拼成「检索资料」块注入题面。模型照样保留全部工具，资料不够可以继续查。
// 这里不认任何具体站点、题目或关键词，全是通用规则。

export type PreCall = { name: string; args: any; result: string };
export type PreResult = { text: string; calls: PreCall[] };

const SEARCH_TIMEOUT_MS = Number(process.env.PRE_SEARCH_MS ?? 7000);
const FETCH_TIMEOUT_MS = Number(process.env.PRE_FETCH_MS ?? 12000);
const MAX_FETCH = Number(process.env.PRE_FETCH_N ?? 3);
const MAX_BLOCK_CHARS = Number(process.env.PRE_BLOCK_CHARS ?? 5200);
const EXCERPT_CHARS = Number(process.env.PRE_EXCERPT_CHARS ?? 900);

const STOP =
  /请问|请|根据|依据|按照|截至|截止|为止|什么|哪些|哪个|哪里|哪儿|多少|是否|是不是|这个|那个|这些|那些|其中|分别|大约|左右|保留|小数|吗|呢|啊|吧|的|了|和|与|及|在|有|是|中|里|约|位|个|号|到/g;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`超时 ${Math.round(ms / 1000)} 秒`)), ms);
    timer.unref?.();
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}


// 关键词：引号/书名号里的原话优先，再加去掉虚词后的短词
function keyTerms(q: string): string[] {
  const out: string[] = [];
  for (const m of q.matchAll(/[「『“"《]([^」』”"》]{2,30})[」』”"》]/g)) {
    const t = m[1].trim();
    if (t) out.push(t);
  }
  const bare = q
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[图片附件[\s\S]*$/g, " ")
    .replace(/[「『“"]([^」』”"]{1,40})[」』”"]/g, " ")
    .replace(/[《]([^》]{1,40})[》]/g, " ")
    .replace(/[「」『』“”"'‘’《》()（）\[\]【】]/g, " ");
  const words = bare
    .split(/[\s，。；：、,.;:?!？!]+/)
    .map((s) => s.replace(STOP, " ").replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 2);
  for (const w of words) {
    if (w.length <= 24) out.push(w);
    else out.push(...w.split(/[^\u4e00-\u9fa5a-zA-Z0-9]+/).filter((x) => x.length >= 2));
  }
  // 去重，保持顺序
  const seen = new Set<string>();
  return out.filter((x) => {
    const k = x.toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function queryKey(s: string): string {
  return s.toLowerCase().replace(/\s+/g, "");
}

export function buildQueries(question: string): string[] {
  const q0 = question
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[图片附件[\s\S]*$/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 110);
  const q1 = q0
    .replace(/[「」『』“”"'‘’《》()（）\[\]【】]/g, " ")
    .replace(/[，。；：、,.;:?!？!]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 110);
  const terms = keyTerms(question);
  const q2 = terms.join(" ").slice(0, 110).trim();

  const list: string[] = [];
  const keys = new Set<string>();
  for (const q of [q0, q1, q2]) {
    const k = queryKey(q);
    if (q.length >= 6 && k && !keys.has(k)) {
      keys.add(k);
      list.push(q);
    }
  }
  return list.slice(0, 3);
}

type Entry = { url: string; block: string };

// searchAll 的输出是「1. 标题（覆盖 xx%）\n 摘要\n url」这样的块
function parseEntries(out: string): Entry[] {
  const res: Entry[] = [];
  for (const raw of out.split(/\n\s*\n/)) {
    const block = raw.trim();
    if (!block) continue;
    const url = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /^https?:\/\/\S+$/.test(l));
    if (url) res.push({ url, block });
  }
  return res;
}

const SKIP_EXT =
  /\.(jpe?g|png|gif|webp|svg|bmp|ico|mp4|mp3|wav|avi|mov|zip|rar|7z|tar|gz|exe|apk|docx?|xlsx?|pptx?)(\?|#|$)/i;

function pickUrls(searchOuts: { q: string; out: string }[], focusWords: string[]): Entry[] {
  const map = new Map<string, { e: Entry; score: number }>();
  searchOuts.forEach(({ out }, qi) => {
    for (const e of parseEntries(out)) {
      if (!/^https?:\/\//.test(e.url) || SKIP_EXT.test(e.url)) continue;
      const low = e.block.toLowerCase();
      let hit = 0;
      for (const w of focusWords) if (w && low.includes(w.toLowerCase().slice(0, 4))) hit++;
      const prev = map.get(e.url);
      const add = (3 - qi) * 2 + Math.min(hit, 4);
      if (prev) prev.score += add;
      else map.set(e.url, { e, score: add });
    }
  });
  return [...map.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_FETCH)
    .map((x) => x.e);
}

export async function preretrieve(question: string): Promise<PreResult> {
  const queries = buildQueries(question);
  if (!queries.length) return { text: "", calls: [] };

  const calls: PreCall[] = [];
  const searchOuts: { q: string; out: string }[] = [];

  const searched = await Promise.all(
    queries.map(async (q, idx) => {
      let out = "";
      try {
        out = await withTimeout(runTool("web_search", { query: q }), SEARCH_TIMEOUT_MS);
      } catch (e) {
        out = `❌ web_search 失败：${e instanceof Error ? e.message : String(e)}`;
      }
      return { idx, q, out };
    })
  );
  searched.sort((a, b) => a.idx - b.idx);
  for (const r of searched) {
    calls.push({ name: "web_search", args: { query: r.q }, result: r.out.slice(0, 2000) });
    if (!r.out.startsWith("❌")) searchOuts.push({ q: r.q, out: r.out });
  }

  const words = keyTerms(question).slice(0, 4);
  const focus = words.join(" ").slice(0, 60);
  const targets = pickUrls(searchOuts, words);

  const fetched = await Promise.all(
    targets.map(async (t) => {
      let out = "";
      try {
        out = await withTimeout(readPage({ url: t.url, focus }), FETCH_TIMEOUT_MS);
      } catch (e) {
        out = `❌ fetch_web 失败：${e instanceof Error ? e.message : String(e)}`;
      }
      return { t, out };
    })
  );
  for (const f of fetched) {
    calls.push({
      name: "fetch_web",
      args: { url: f.t.url, focus },
      result: f.out.slice(0, 2000)
    });
  }

  const chunks: string[] = [];
  chunks.push("\n\n[检索资料（系统预先检索，供参考；引用数字、日期、名称请以原文为准，资料不够可以继续用工具查）]");
  for (const s of searchOuts) {
    chunks.push(`◆ 检索词：${s.q}\n${s.out.slice(0, 900)}`);
  }
  for (const f of fetched) {
    if (f.out.startsWith("❌") || f.out.length < 40) continue;
    const text = f.out.replace(/\n{2,}/g, "\n").slice(0, EXCERPT_CHARS);
    chunks.push(`◆ 原文摘录：${f.t.url}\n${text}`);
  }

  let text = chunks.join("\n\n");
  if (text.length > MAX_BLOCK_CHARS) text = text.slice(0, MAX_BLOCK_CHARS) + "\n（资料过长，已截断）";
  return { text, calls };
}

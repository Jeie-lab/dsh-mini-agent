import type { Tool } from "./types";

const ENGINES = ["bing.com", "google.com", "baidu.com", "so.com", "sogou.com", "yandex.com"];
const seen = new Set<string>();

function isSearchPage(url: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\./, "");
    if (h.startsWith("search.") || /\/search/i.test(u.pathname)) return true;
    if (ENGINES.some((e) => h === e || h.endsWith("." + e))) return u.searchParams.has("q");
    return false;
  } catch {
    return false;
  }
}

function key(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/$/, "");
  } catch {
    return url;
  }
}

function strip(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-zA-Z]{2,8};/g, " ")
    .replace(/[ \t\u3000]+/g, " ")
    .replace(/\n{2,}/g, "\n");
}

const seg = new Intl.Segmenter("zh", { granularity: "word" });

function terms(s: string): string[] {
  const out = new Set<string>();
  for (const x of seg.segment(s)) {
    const w = x.segment.trim().toLowerCase();
    if (x.isWordLike && w.length >= 2) out.add(w);
  }
  return [...out];
}

function pick(text: string, words: string[]): string {
  const paras = text
    .split("\n")
    .map((p) => p.trim())
    .filter((p) => p.length > 30);
  if (!paras.length) return text.slice(0, 2000);
  if (!words.length) return paras.slice(0, 6).join("\n").slice(0, 2000);

  const scored = paras.map((p, i) => {
    const low = p.toLowerCase();
    let hit = 0;
    for (const w of words) if (low.includes(w)) hit++;
    return { p, s: hit * 10 + (i < 5 ? 3 : 0) - p.length / 3000 };
  });
  scored.sort((a, b) => b.s - a.s);
  const top = scored.filter((x) => x.s > 5).slice(0, 3).map((x) => x.p);
  return (top.length ? top : paras.slice(0, 3)).join("\n").slice(0, 2000);
}

const UA_DESKTOP =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const UA_MOBILE =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const BASE_HEADERS: Record<string, string> = {
  "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
};

// 有些站对桌面 UA 回 401/403，但移动端 UA 能读到；被拒时自动换一次 UA。
async function fetchPage(url: string): Promise<Response> {
  try {
    let res = await fetch(url, { headers: { ...BASE_HEADERS, "user-agent": UA_DESKTOP } });
    if (res.status === 401 || res.status === 403) {
      try {
        await res.body?.cancel();
      } catch {
        /* 丢弃旧响应不影响重试 */
      }
      res = await fetch(url, { headers: { ...BASE_HEADERS, "user-agent": UA_MOBILE } });
    }
    return res;
  } catch (e: any) {
    const code = e?.cause?.code ?? e?.message ?? "未知";
    throw new Error(`网络不通（${code}）`);
  }
}

export const fetchWebTool: Tool = {
  name: "fetch_web",
  description:
    "读取一个具体网页的正文。不要传搜索引擎的结果页（地址里带 /search 或 ?q= 的），那是目录不是文章；从搜索结果里挑一条具体链接来读。可用 focus 说明你要找什么（两三个关键词），只会回最相关的几段，最多 2000 字。同一页一次对话只读一次。",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "要抓取的网页地址，必须带 http 或 https" },
      focus: { type: "string", description: "想从这页里找什么，两三个关键词，例如「湛江 湿度」" },
    },
    required: ["url"],
  },
  async run(args) {
    const url = String(args.url ?? "");

    if (!/^https?:\/\//.test(url)) throw new Error("地址必须以 http 或 https 开头");
    if (isSearchPage(url)) {
      throw new Error("这是搜索结果页，里面没有正文。请从结果里挑一条具体链接再读");
    }
    const k = key(url);
    if (seen.has(k)) throw new Error("这一页本次对话已经读过了，换一个来源");
    seen.add(k);

    const res = await fetchPage(url);
    if (!res.ok) {
      const tail = res.status === 401 || res.status === 403 ? "（换移动端 UA 仍被拒）" : "";
      throw new Error(`HTTP ${res.status}${tail}`);
    }

    const html = await res.text();
    const text = strip(html).trim();
    if (text.length < 200) {
      throw new Error(`正文只有 ${text.length} 字，多半是反爬拦截或空壳页面，换一个来源`);
    }

    const body = pick(text, terms(String(args.focus ?? "")));
    return `${body}\n\n[${url}]`;
  },
};

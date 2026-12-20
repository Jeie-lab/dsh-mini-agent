import type { Tool } from "./types";
import { decodeBody, strip, siteLinks, imageLinks } from "./html";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { firecrawlScrape } from "./firecrawl";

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

const seg = new Intl.Segmenter("zh", { granularity: "word" });

function terms(s: string): string[] {
  const out = new Set<string>();
  for (const x of seg.segment(s)) {
    const w = x.segment.trim().toLowerCase();
    if (x.isWordLike && w.length >= 2) out.add(w);
  }
  return [...out];
}

// 网页按 <p> 换行，PDF 按物理行换行。统一切成一百来字的块再来打分，
// 否则 PDF 里一行只有二三十字，按行过滤会被整段丢掉。
function chunks(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: string[] = [];
  let cur = "";
  for (const l of lines) {
    cur = cur ? `${cur}\n${l}` : l;
    if (cur.length >= 120) {
      out.push(cur);
      cur = "";
    }
  }
  if (cur) out.push(cur);
  return out;
}

function pick(text: string, words: string[]): string {
  const paras = chunks(text).filter((p) => p.length > 30);
  if (!paras.length) return text.slice(0, 2000);
  if (!words.length) return paras.slice(0, 4).join("\n").slice(0, 2000);

  const scored = paras
    .map((p, i) => {
      const low = p.toLowerCase();
      let hit = 0;
      for (const w of words) if (low.includes(w)) hit++;
      return { p, i, s: hit * 10 + (i < 5 ? 3 : 0) - p.length / 3000 };
    })
    .filter((x) => x.s > 5)
    .sort((a, b) => b.s - a.s);

  if (!scored.length) return paras.slice(0, 4).join("\n").slice(0, 2000);

  // 命中的块按原文顺序拼回去，总量控制在 1800 字以内
  const chosen: typeof scored = [];
  let total = 0;
  for (const x of scored) {
    chosen.push(x);
    total += x.p.length + 1;
    if (total >= 1800) break;
  }
  chosen.sort((a, b) => a.i - b.i);
  return chosen.map((x) => x.p).join("\n").slice(0, 2000);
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

const MAX_PDF_BYTES = 30 * 1024 * 1024;

function isPdf(res: Response, buf: Buffer): boolean {
  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("pdf")) return true;
  return buf.subarray(0, 1024).toString("latin1").trimStart().startsWith("%PDF-");
}

// 公告、财报这类 PDF 指定简体字去查，正文可能是繁体，所以要靠调用方给的 focus 词去命中。
function extractPdfText(buf: Buffer): Promise<{ pages: number; text: string }> {
  return (async () => {
    // pdf.js 默认不带中文 CMap，不传 cMapUrl 的话中文会全部丢失，只剩数字和字母
    const base = path.dirname(require.resolve("pdfjs-dist/package.json"));
    const doc = await getDocumentProxy(new Uint8Array(buf), {
      cMapUrl: path.join(base, "cmaps") + path.sep,
      cMapPacked: true,
      standardFontDataUrl: path.join(base, "standard_fonts") + path.sep,
      verbosity: 0
    });
    const { totalPages, text } = await extractText(doc, { mergePages: true });
    const s = Array.isArray(text) ? text.join("\n") : String(text ?? "");
    return { pages: totalPages, text: s };
  })();
}

// Markdown 里图片链接、空行、纯符号不算正文；防止把登录壳页当成正文交差
function meaningfulLen(md: string): number {
  const t = md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~\-|]/g, " ");
  return t.replace(/\s+/g, "").length;
}

// 登录页、验证码页、必须开 JS 才能显示的页，去掉标签也有两三百字，但不是正文。
// 短页面里命中这些特征就不拿来交差，换 Firecrawl 再试或直接放弃。
export function looksLikeShell(text: string): boolean {
  if (text.length >= 1200) return false;
  const t = text.slice(0, 1200);
  if (
    /请(?:先)?登录|登录后(?:查看|继续|可见)|扫码登录|账号登录|立即登录|安全验证|人机验证|滑块验证|拖动滑块|访问过于频繁|captcha|verify you are human|checking your browser|enable javascript|请开启\s*javascript|请启用\s*javascript|浏览器版本过低/i.test(
      t
    )
  ) {
    return true;
  }
  if (/立即前往/.test(t) && /登录|注册|验证/.test(t) && t.length < 400) return true;
  return false;
}

async function viaFirecrawl(url: string, focus: string[]): Promise<string | null> {
  try {
    const md = await firecrawlScrape(url, 9000);
    if (meaningfulLen(md) < 150 || looksLikeShell(md)) return null;
    const imgs = imageLinks(md, url);
    const extra = imgs.length ? `\n\n[页内图片直链，要看图时可传给 read_image]\n${imgs.join("\n")}` : "";
    return `${pick(md.trim(), focus)}${extra}\n\n[${url}]`;
  } catch {
    return null;
  }
}

// 抓一页正文：本地 fetch 优先（快、熟），失败或只拿到空壳页时用 Firecrawl 渲染兜底。
// 不记「已读过」，工具入口调用这一份实现。
export async function readPage(args: any): Promise<string> {
  const url = String(args.url ?? "");
  if (!/^https?:\/\//.test(url)) throw new Error("地址必须以 http 或 https 开头");
  if (isSearchPage(url)) {
    throw new Error("这是搜索结果页，里面没有正文。请从结果里挑一条具体链接再读");
  }
  const focus = terms(String(args.focus ?? ""));

  let res: Response | null = null;
  let buf: Buffer | null = null;
  let failMsg = "";
  try {
    res = await fetchPage(url);
    if (!res.ok) {
      const tail = res.status === 401 || res.status === 403 ? "（换移动端 UA 仍被拒）" : "";
      failMsg = `HTTP ${res.status}${tail}`;
      res = null;
    } else {
      const len = Number(res.headers.get("content-length") ?? 0);
      if (len > MAX_PDF_BYTES) {
        throw new Error(`文件太大（${Math.round(len / 1048576)}MB），读不了`);
      }
      buf = Buffer.from(await res.arrayBuffer());
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/^文件太大/.test(msg)) throw e;
    failMsg = msg;
  }

  if (res && buf) {
    if (isPdf(res, buf)) {
      if (buf.length > MAX_PDF_BYTES) throw new Error(`文件太大（${Math.round(buf.length / 1048576)}MB），读不了`);
      try {
        const { pages, text } = await extractPdfText(buf);
        const clean = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
        if (clean.length >= 100) {
          return `${pick(clean, focus)}\n\n[PDF 共 ${pages} 页]\n[${url}]`;
        }
      } catch {
        /* PDF 本地解析失败时，再让 Firecrawl 试一次 */
      }
      const fc = await viaFirecrawl(url, focus);
      if (fc) return fc;
      throw new Error("这个 PDF 提取不到文字（可能是扫描件），换一个来源或找带文字层的版本");
    }

    const html = decodeBody(buf, res.headers.get("content-type") ?? "");
    const text = strip(html, url).trim();
    if (text.length >= 200 && !looksLikeShell(text)) {
      const nav = siteLinks(html, url);
      let extra = nav.length ? `\n\n[页内栏目/列表链接，供进一步打开]\n${nav.join("\n")}` : "";
      const imgs = imageLinks(html, url);
      if (imgs.length) extra += `\n\n[页内图片直链，要看图时可传给 read_image]\n${imgs.join("\n")}`;
      return `${pick(text, focus)}${extra}\n\n[${url}]`;
    }
    const fc = await viaFirecrawl(url, focus);
    if (fc) return fc;
    if (looksLikeShell(text)) {
      throw new Error("这一页是登录或安全验证页面，正文要登录后才看得到，换一个来源");
    }
    throw new Error(`正文只有 ${text.length} 字，多半是反爬拦截或空壳页面，换一个来源`);
  }

  const fc = await viaFirecrawl(url, focus);
  if (fc) return fc;
  throw new Error(failMsg || "抓取失败");
}

export const fetchWebTool: Tool = {
  name: "fetch_web",
  description:
    "读取一个具体网页或 PDF 的正文，最多回 2000 字。公告、财报、研报的 .pdf 直链可以直接传，会提取文字层。不要传搜索引擎的结果页（地址里带 /search 或 ?q= 的），那是目录不是文章；从搜索结果里挑一条具体链接来读。可用 focus 说明你要找什么（两三个关键词），只会回最相关的几段。同一页一次对话只读一次。",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "要抓取的网页地址，必须带 http 或 https" },
      focus: { type: "string", description: "想从这页里找什么，两三个关键词，例如「湛江 湿度」" },
    },
    required: ["url"],
  },
  timeoutMs: 18000,
  async run(args) {
    const url = String(args.url ?? "");

    if (!/^https?:\/\//.test(url)) throw new Error("地址必须以 http 或 https 开头");
    if (isSearchPage(url)) {
      throw new Error("这是搜索结果页，里面没有正文。请从结果里挑一条具体链接再读");
    }
    const k = key(url);
    if (seen.has(k)) throw new Error("这一页本次对话已经读过了，换一个来源");
    seen.add(k);

    return await readPage(args);
  },
};

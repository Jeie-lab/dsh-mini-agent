import type { Tool } from "./types";
import { decodeBody } from "./html";

const UA_DESKTOP =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const UA_MOBILE =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";

function decodeEnt(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

function cleanText(s: string): string {
  return decodeEnt(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function normDate(s: string): string {
  const m = s.match(/(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
  if (!m) return "";
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

type Item = { date: string; title: string; link: string };

function parseItems(html: string, baseUrl: string): Item[] {
  const out: Item[] = [];
  const seen = new Set<string>();
  const blocks = html.match(/<(?:li|tr|dd)\b[\s\S]*?<\/(?:li|tr|dd)>/gi) ?? [];
  for (const b of blocks) {
    const dm = b.match(/20\d{2}[-/年.]\d{1,2}[-/月.]\d{1,2}/);
    if (!dm) continue;
    const date = normDate(dm[0]);
    const am = b.match(/<a\b[^>]*href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/i);
    if (!am) continue;
    const href = am[1].trim();
    if (!href || /^(javascript:|#|mailto:)/i.test(href)) continue;
    let link = href;
    try {
      link = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    const titleAttr = am[0].match(/\btitle=['"]([^'"]+)['"]/i);
    let title = cleanText((titleAttr ? titleAttr[1] : am[2]) ?? "");
    if (title.length < 4) title = cleanText(am[2]);
    if (title.length < 4) continue;
    if (seen.has(link)) continue;
    seen.add(link);
    out.push({ date, title, link });
  }
  return out;
}

function nextPage(html: string, baseUrl: string): string | null {
  try {
    const cur = new URL(baseUrl);
    const curN = Number((cur.pathname.match(/list(\d+)\.(?:htm|psp)$/i) ?? [])[1] ?? 1);
    let best: { n: number; url: string } | null = null;
    for (const m of html.matchAll(/href=['"]([^'"]*list(\d+)\.(?:htm|psp)[^'"]*)['"]/gi)) {
      const n = Number(m[2]);
      if (n > curN && (!best || n < best.n)) {
        try {
          best = { n, url: new URL(m[1], baseUrl).toString() };
        } catch {
          /* ignore */
        }
      }
    }
    return best ? best.url : null;
  } catch {
    return null;
  }
}

async function getHtml(url: string): Promise<string> {
  const go = (ua: string) => fetch(url, { headers: { "user-agent": ua, "accept-language": "zh-CN,zh;q=0.9" } });
  let res = await go(UA_DESKTOP);
  if (res.status === 401 || res.status === 403) {
    try {
      await res.body?.cancel();
    } catch {
      /* ignore */
    }
    res = await go(UA_MOBILE);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return decodeBody(Buffer.from(await res.arrayBuffer()), res.headers.get("content-type") ?? "");
}

export const fetchListTool: Tool = {
  name: "fetch_list",
  description:
    "读取一个列表页（通知、公告、新闻、索引页），按「日期 | 标题 | 链接」逐条列出并自动翻下一页（默认 3 页，最多 40 页）。适合同一栏目里按时间段统计条数或找某天的条目：可传 since/until（YYYY-MM-DD）只回区间内条目，表头会给区间条数；需要更多页就把 pages 调大。",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "列表首页地址，必须带 http 或 https" },
      pages: { type: "number", description: "最多连读几页，默认 3，最多 40" },
      since: { type: "string", description: "可选，起始日期 YYYY-MM-DD（含当天）" },
      until: { type: "string", description: "可选，截止日期 YYYY-MM-DD（含当天）" }
    },
    required: ["url"]
  },
  timeoutMs: 30000,
  async run(args) {
    const url = String(args.url ?? "");
    if (!/^https?:\/\//.test(url)) throw new Error("地址必须以 http 或 https 开头");
    const maxPages = Math.max(1, Math.min(Number(args.pages ?? 3) || 3, 40));
    const since = String(args.since ?? "").trim();
    const until = String(args.until ?? "").trim();

    const all: Item[] = [];
    const seen = new Set<string>();
    let page = url;
    let pagesRead = 0;
    for (let p = 0; p < maxPages && page; p++) {
      const html = await getHtml(page);
      pagesRead++;
      const items = parseItems(html, page);
      for (const it of items) {
        if (seen.has(it.link)) continue;
        seen.add(it.link);
        all.push(it);
      }
      const nxt = nextPage(html, page);
      if (!nxt || nxt === page || seen.has(nxt)) break;
      page = nxt;
    }
    if (!all.length) throw new Error("这个页面没有解析到带日期的列表条目；它可能不是列表页，或列表靠 JS 加载，换一个栏目页或改用 fetch_web");

    const dated = all.filter((x) => x.date).sort((a, b) => a.date.localeCompare(b.date));
    const picked = dated.filter(
      (x) => (!since || x.date >= since) && (!until || x.date <= until)
    );
    const lines = picked.map((it) => `${it.date} | ${it.title} | ${it.link}`);
    let body = lines.join("\n");
    const cap = 9000;
    if (body.length > cap) {
      body = body.slice(0, cap) + `\n…（区间内 ${picked.length} 条，只显示前面部分；把 pages 调小或把区间收窄）`;
    }
    const range = since || until ? `，${since || "最早"} ~ ${until || "最新"} 内 ${picked.length} 条` : "";
    return `[列表读取 ${pagesRead} 页，共 ${all.length} 条，日期跨度 ${dated[0]?.date ?? "?"} ~ ${dated[dated.length - 1]?.date ?? "?"}${range}]\n${body}`;
  }
};

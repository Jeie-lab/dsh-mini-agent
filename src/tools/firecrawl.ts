// Firecrawl 抓取：把页面渲染后转成 Markdown（表格保留成 | 行 | 行 |）。
// 本地 fetch 遇到 JS 渲染页、反爬壳页时拿不到正文，用它兜底。
// 有 key 就带上（放服务器 .env，不进仓库）；没 key 也试一下公开端点。

const ENDPOINT = process.env.FIRECRAWL_ENDPOINT ?? "https://api.firecrawl.dev";

export type FirecrawlPage = { markdown: string; metadata: Record<string, any> };

export async function firecrawlScrapeData(url: string, timeoutMs = 9000): Promise<FirecrawlPage> {
  if (process.env.FIRECRAWL === "0") throw new Error("Firecrawl 已关闭");
  const key = process.env.FIRECRAWL_API_KEY ?? "";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(`${ENDPOINT}/v2/scrape`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {})
      },
      body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: any = await res.json();
    const md = typeof data?.data?.markdown === "string" ? data.data.markdown : "";
    if (!md) throw new Error("没有抓到正文");
    return { markdown: md, metadata: (data?.data?.metadata ?? {}) as Record<string, any> };
  } finally {
    clearTimeout(timer);
  }
}

export async function firecrawlScrape(url: string, timeoutMs = 9000): Promise<string> {
  const page = await firecrawlScrapeData(url, timeoutMs);
  return page.markdown;
}

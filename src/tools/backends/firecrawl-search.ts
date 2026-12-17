import type { Backend, Hit } from "./types";

// Firecrawl 搜索：免密钥也能用，返回结构化的 { url, title, description }。
// serper/tavily 是主后端；这里作为第二个能用的来源，避免某个后端额度耗尽时只剩一家在搜。
const ENDPOINT = process.env.FIRECRAWL_ENDPOINT ?? "https://api.firecrawl.dev";

export const firecrawlSearch: Backend = {
  name: "firecrawl",
  async search(query: string, n: number): Promise<Hit[]> {
    if (process.env.FIRECRAWL === "0") return [];
    const key = process.env.FIRECRAWL_API_KEY ?? "";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    timer.unref?.();
    try {
      const res = await fetch(`${ENDPOINT}/v2/search`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(key ? { authorization: `Bearer ${key}` } : {})
        },
        body: JSON.stringify({ query, limit: Math.max(3, Math.min(n, 10)) }),
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: any = await res.json();
      const raw: any[] = Array.isArray(data?.data?.web)
        ? data.data.web
        : Array.isArray(data?.data)
          ? data.data
          : [];
      return raw
        .map((h: any) => ({
          title: String(h?.title ?? ""),
          link: String(h?.url ?? ""),
          snippet: String(h?.description ?? h?.snippet ?? "")
        }))
        .filter((h: Hit) => h.link)
        .slice(0, n);
    } finally {
      clearTimeout(timer);
    }
  }
};

import type { Tool } from "./tool-types";

type Item = { title: string; link: string; snippet?: string };

function pickTop(items: Item[], query: string, n = 3): Item[] {
  const seen = new Set<string>();
  const words = query.split(/\s+/).filter((w) => w.length > 1);

  return items
    .filter((it) => {
      if (!it.link || seen.has(it.link)) return false;
      seen.add(it.link);
      return true;
    })
    .map((it) => {
      let score = 0;
      for (const w of words) {
        if (it.title?.includes(w)) score += 2;
        if (it.snippet?.includes(w)) score += 1;
      }
      return { it, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.it);
}

export const webSearchTool: Tool = {
  name: "web_search",
  description: "在互联网上搜索信息，返回筛选后的前 3 条结果",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "搜索关键词" }
    },
    required: ["query"]
  },
  async run(args) {
    const key = process.env.SERPER_API_KEY;
    if (!key) return "缺少 SERPER_API_KEY";

    try {
      const res = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: { "X-API-KEY": key, "Content-Type": "application/json" },
        body: JSON.stringify({ q: args.query, num: 10 })
      });
      if (!res.ok) return `搜索失败，HTTP ${res.status}`;

      const data: any = await res.json();
      const raw: Item[] = data.organic ?? [];
      const top = pickTop(raw, args.query, 3);
      if (top.length === 0) return "没搜到结果";

      const body = top
        .map((it, i) => `${i + 1}. ${it.title}\n   ${it.snippet ?? ""}\n   ${it.link}`)
        .join("\n\n");

      return `[搜索 "${args.query}"：原始 ${raw.length} 条，去重排序后采用 ${top.length} 条]\n\n${body}`;
    } catch (e) {
      return `搜索失败：${e instanceof Error ? e.message : String(e)}`;
    }
  }
};

import { webSearch } from "./search";

export const toolSchemas = [
  {
    type: "function" as const,
    function: {
      name: "fetch_web",
      description: "抓取一个网页，返回去掉 HTML 标签后的纯文本，最多 4000 字",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "要抓取的网址，必须带 http 或 https" }
        },
        required: ["url"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "web_search",
      description: "在互联网上搜索信息，返回前 5 条结果的标题、摘要和链接",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "搜索关键词" }
        },
        required: ["query"]
      }
    }
  }
];

async function fetchWeb(url: string): Promise<string> {
  try {
    const res = await fetch(url);
    if (!res.ok) return `抓取失败，HTTP ${res.status}`;
    const html = await res.text();
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return text.slice(0, 4000);
  } catch (e) {
    return `抓取失败：${e instanceof Error ? e.message : String(e)}`;
  }
}

export async function runTool(name: string, args: any): Promise<string> {
  if (name === "fetch_web") return fetchWeb(args.url);
  if (name === "web_search") return webSearch(args.query);
  return `未知工具：${name}`;
}

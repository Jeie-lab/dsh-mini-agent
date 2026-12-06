import type { Tool } from "./tool-types";

export const fetchWebTool: Tool = {
  name: "fetch_web",
  description: "抓取一个网页，返回去掉 HTML 标签后的纯文本，最多 4000 字",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "要抓取的网址，必须带 http 或 https" }
    },
    required: ["url"]
  },
  async run(args) {
    try {
      const res = await fetch(args.url);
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
};

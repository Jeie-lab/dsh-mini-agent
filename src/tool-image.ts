import type { Tool } from "./tool-types";

export const imageSearchTool: Tool = {
  name: "search_images",
  description:
    "搜索现成的图片。用户说「有没有图」「长什么样」「给我看看」「配个图」「拿来对比」「给个图片链接」时用。返回可直接打开的图片地址和来源页面。只能找已有的图，不能生成新图，也看不到图片内容",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "图片搜索关键词，用具体的人名或事物名" }
    },
    required: ["query"]
  },
  async run(args) {
    const key = process.env.SERPER_API_KEY;
    if (!key) throw new Error("缺少 SERPER_API_KEY");

    const res = await fetch("https://google.serper.dev/images", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ q: args.query, num: 5 })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data: any = await res.json();
    const imgs: any[] = data.images ?? [];
    if (imgs.length === 0) throw new Error("没搜到图片");

    return imgs
      .slice(0, 5)
      .map(
        (it, i) =>
          `${i + 1}. ${it.title}\n   图片地址: ${it.imageUrl}\n   来源页面: ${it.link}`
      )
      .join("\n\n");
  }
};

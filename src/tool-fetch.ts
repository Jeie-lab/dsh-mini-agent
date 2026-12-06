import type { Tool } from "./tool-types";

export const fetchWebTool: Tool = {
  name: "fetch_web",
  description:
    "读取一个网页的正文内容。用户给了具体网址，或搜索结果里某条链接值得细看时用。返回纯文本，读不了图片，也只能看到前 4000 字",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "要抓取的网址，必须带 http 或 https" }
    },
    required: ["url"]
  },
  async run(args) {
    let res: Response;
    try {
      res = await fetch(args.url);
    } catch (e: any) {
      const code = e?.cause?.code ?? e?.message ?? "未知";
      throw new Error(`网络不通（${code}）`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const html = await res.text();
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (text.length < 50) throw new Error("页面没有可读正文");
    return text.slice(0, 4000);
  }
};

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
  }
];

async function fetchWeb(url: string): Promise<string> {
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
}

export async function runTool(name: string, args: any): Promise<string> {
  if (name === "fetch_web") return fetchWeb(args.url);
  return `未知工具：${name}`;
}

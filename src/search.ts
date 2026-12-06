export async function webSearch(query: string): Promise<string> {
  const key = process.env.SERPER_API_KEY;
  if (!key) return "缺少 SERPER_API_KEY，请在 .env 里配置";

  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": key,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ q: query, num: 10 })
  });

  if (!res.ok) return `搜索失败，HTTP ${res.status}`;

  const data: any = await res.json();
  const items: any[] = data.organic ?? [];
  if (items.length === 0) return "没搜到结果";

  return items
    .slice(0, 5)
    .map((it, i) => `${i + 1}. ${it.title}\n   ${it.snippet}\n   ${it.link}`)
    .join("\n\n");
}

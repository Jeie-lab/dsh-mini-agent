import type { Backend, Hit } from "./types";

export const tavily: Backend = {
  name: "tavily",
  async search(query, n) {
    const key = process.env.TAVILY_API_KEY;
    if (!key) throw new Error("缺少 TAVILY_API_KEY");

    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({
        api_key: key,
        query,
        max_results: n,
        search_depth: "basic"
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data: any = await res.json();
    return (data.results ?? []).map((it: any): Hit => ({
      title: it.title,
      link: it.url,
      snippet: it.content?.slice(0, 300)
    }));
  }
};

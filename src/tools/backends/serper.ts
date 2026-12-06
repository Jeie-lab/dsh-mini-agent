import type { Backend, Hit } from "./types";

export const serper: Backend = {
  name: "serper",
  async search(query, n) {
    const key = process.env.SERPER_API_KEY;
    if (!key) throw new Error("缺少 SERPER_API_KEY");

    const res = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ q: query, num: n })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data: any = await res.json();
    return (data.organic ?? []).map((it: any): Hit => ({
      title: it.title,
      link: it.link,
      snippet: it.snippet
    }));
  }
};

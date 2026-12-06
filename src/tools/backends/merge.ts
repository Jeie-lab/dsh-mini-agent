import type { Hit } from "./types";
import { serper } from "./serper";
import { tavily } from "./tavily";

const BACKENDS = [serper, tavily];

function score(hit: Hit, words: string[], seenBy: number) {
  let s = 0;
  for (const w of words) {
    if (hit.title?.includes(w)) s += 2;
    if (hit.snippet?.includes(w)) s += 1;
  }
  return s + (seenBy - 1) * 3;
}

export async function searchAll(query: string, n = 3): Promise<string> {
  const results = await Promise.all(
    BACKENDS.map(async (b) => {
      try {
        return { name: b.name, hits: await b.search(query, 10), err: "" };
      } catch (e) {
        return {
          name: b.name,
          hits: [] as Hit[],
          err: e instanceof Error ? e.message : String(e)
        };
      }
    })
  );

  const raw = results.reduce((a, r) => a + r.hits.length, 0);
  const counts = results
    .map((r) => (r.err ? `${r.name} 失败(${r.err})` : `${r.name} ${r.hits.length} 条`))
    .join(" + ");

  if (raw === 0) throw new Error(`所有后端都没结果：${counts}`);

  const words = query.split(/\s+/).filter((w) => w.length > 1);
  const merged = new Map<string, { hit: Hit; seenBy: number }>();
  for (const r of results) {
    for (const h of r.hits) {
      if (!h.link) continue;
      const key = h.link.replace(/\/$/, "");
      const prev = merged.get(key);
      if (prev) prev.seenBy += 1;
      else merged.set(key, { hit: h, seenBy: 1 });
    }
  }

  const ranked = [...merged.values()]
    .map((m) => ({ ...m, s: score(m.hit, words, m.seenBy) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, n);

  const trace = `[融合检索 "${query}"：${counts} = 原始 ${raw} 条，去重 ${merged.size} 条，采用 ${ranked.length} 条]`;

  const body = ranked
    .map((r, i) => {
      const mark = r.seenBy > 1 ? "（双源印证）" : "";
      return `${i + 1}. ${r.hit.title}${mark}\n   ${r.hit.snippet ?? ""}\n   ${r.hit.link}`;
    })
    .join("\n\n");

  return `${trace}\n\n${body}`;
}

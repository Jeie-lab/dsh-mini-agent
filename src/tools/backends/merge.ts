import type { Backend, Hit } from "./types";
import { serper } from "./serper";
import { tavily } from "./tavily";
import { firecrawlSearch } from "./firecrawl-search";

const PRIMARY = [serper, tavily];
// 免密钥端点有限流（平台上网关里实测第 6 次起 429），只在主后端结果太薄时才补它

// 中文没有空格，整句拿去 includes 永远对不上，
// 所以先按 2 字一组切成词，再按词算命中。
const STOP = new Set([
  "的", "了", "是", "和", "与", "在", "有", "吗", "呢", "啊",
  "个", "这", "那", "我", "你", "他", "就", "都", "也", "很"
]);

function tokenize(q: string): string[] {
  const out = new Set<string>();
  const parts = q.toLowerCase().match(/[\u4e00-\u9fa5]+|[a-z0-9]+/g) ?? [];
  for (const p of parts) {
    if (/^[a-z0-9]+$/.test(p)) {
      if (p.length > 1) out.add(p);
      continue;
    }
    if (p.length === 1) {
      out.add(p);
      continue;
    }
    for (let i = 0; i < p.length - 1; i++) {
      const w = p.slice(i, i + 2);
      if (STOP.has(w[0]) || STOP.has(w[1])) continue;
      out.add(w);
    }
  }
  return [...out];
}

// 域名权重：百科和官方站给分，内容农场压一压
function domainBonus(link: string): number {
  let host = "";
  try {
    host = new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return 0;
  }
  if (host.endsWith("wikipedia.org") || host === "baike.baidu.com") return 4;
  if (host.endsWith(".gov.cn") || host.endsWith(".edu.cn")) return 3;
  if (host === "zhihu.com" || host === "sspai.com" || host === "36kr.com") return 1;
  if (/csdn\.net$|cnblogs\.com$|zhidao\.baidu\.com$/.test(host)) return -2;
  return 0;
}

// 主排序看覆盖率：问题里的词，这条结果命中了几成
function rate(hit: Hit, words: string[], seenBy: number) {
  const title = (hit.title ?? "").toLowerCase();
  const snippet = (hit.snippet ?? "").toLowerCase();
  let covered = 0;
  let base = 0;
  for (const w of words) {
    const inTitle = title.includes(w);
    const inSnippet = snippet.includes(w);
    if (inTitle || inSnippet) covered++;
    if (inTitle) base += 2;
    else if (inSnippet) base += 1;
  }
  const coverage = words.length ? covered / words.length : 0;
  // 多路（多后端、多搜索词）都命中的链接加权；封顶 4 路，免得靠重复压过覆盖率
  const s = coverage * 100 + base * 5 + (Math.min(seenBy, 4) - 1) * 3 + domainBonus(hit.link);
  return { s, coverage };
}

function mergeHits(results: { hits: Hit[] }[]): Map<string, { hit: Hit; seenBy: number }> {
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
  return merged;
}

type Gather = {
  q: string;
  counts: string;
  raw: number;
  merged: Map<string, { hit: Hit; seenBy: number }>;
};

async function gatherOne(query: string): Promise<Gather> {
  const run = async (b: Backend) => {
    try {
      return { name: b.name, hits: await b.search(query, 10), err: "" };
    } catch (e) {
      return {
        name: b.name,
        hits: [] as Hit[],
        err: e instanceof Error ? e.message : String(e)
      };
    }
  };

  const results: { name: string; hits: Hit[]; err: string }[] = await Promise.all(PRIMARY.map(run));
  let merged = mergeHits(results);

  // serper/tavily 收集到的去重结果不足 4 条（额度耗尽、冷门查询、被限流）时才动用 Firecrawl。
  if (merged.size < 4) {
    results.push(await run(firecrawlSearch));
    merged = mergeHits(results);
  }

  const raw = results.reduce((a, r) => a + r.hits.length, 0);
  const counts = results
    .map((r) => (r.err ? `${r.name} 失败(${r.err})` : `${r.name} ${r.hits.length} 条`))
    .join(" + ");
  return { q: query, counts, raw, merged };
}

// 多路搜索：同一个问题用原词 + 改写词各搜一遍（并发），结果合到一个池子里再去重排序。
// 不同措辞召回的链接不同，有的页面只有某种说法才搜得到。
export async function searchAllMulti(queries: string[], n = 3): Promise<string> {
  const qs = queries.map((q) => q.trim()).filter(Boolean);
  if (!qs.length) throw new Error("搜索词为空");

  const gs = await Promise.all(qs.map(gatherOne));
  const totalRaw = gs.reduce((a, g) => a + g.raw, 0);
  if (totalRaw === 0) {
    throw new Error(`所有后端都没结果：${gs.map((g) => `${g.q}：${g.counts}`).join("；")}`);
  }

  // 合并：同一链接在多路里出现就累加 seenBy
  const pooled = new Map<string, { hit: Hit; seenBy: number }>();
  for (const g of gs) {
    for (const [key, v] of g.merged) {
      const prev = pooled.get(key);
      if (prev) prev.seenBy += v.seenBy;
      else pooled.set(key, { hit: v.hit, seenBy: v.seenBy });
    }
  }

  const words = tokenize(qs[0]);
  const ranked = [...pooled.values()]
    .map((m) => ({ ...m, ...rate(m.hit, words, m.seenBy) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, n);

  const perQ = gs
    .map((g) => `${g.q === qs[0] ? "" : "变体"}「${g.q}」${g.counts}`)
    .join("；");
  const rawSum = gs.reduce((a, g) => a + g.raw, 0);
  const trace =
    qs.length === 1
      ? `[融合检索 ${perQ} = 原始 ${rawSum} 条，去重 ${pooled.size} 条，采用 ${ranked.length} 条]`
      : `[融合检索 ${qs.length} 路（原词+变体）：${perQ} = 原始 ${rawSum} 条，去重 ${pooled.size} 条，采用 ${ranked.length} 条]`;

  const body = ranked
    .map((r, i) => {
      const mark = `覆盖 ${Math.round(r.coverage * 100)}%${r.seenBy > 1 ? "·多源" : ""}`;
      return `${i + 1}. ${r.hit.title}（${mark}）\n   ${r.hit.snippet ?? ""}\n   ${r.hit.link}`;
    })
    .join("\n\n");

  return `${trace}\n\n${body}`;
}

export async function searchAll(query: string, n = 3): Promise<string> {
  return searchAllMulti([query], n);
}

import type { Tool } from "./types";
import { firecrawlScrapeData } from "./firecrawl";

// 视频频道「播放量最高」榜单。
// YouTube 的频道页对普通抓取是 JS 壳、从这台机器直连也可能被重置，
// 所以改走一个公开的第三方镜像页（地址由环境变量 VIDEO_MIRROR 配置，频道页带 sort_by=popular 参数），
// 用 Firecrawl 取回渲染后的文字，解析「播放量 | 标题 | 链接」后按播放量倒序。
// 只读公开页面，不用登录态。
function mirrorBase(): string {
  const v = (process.env.VIDEO_MIRROR ?? "").trim().replace(/\/+$/, "");
  if (!v) throw new Error("未配置视频镜像地址（环境变量 VIDEO_MIRROR）");
  return v;
}

export function parseNum(s: string): number {
  const m = s.trim().match(/(\d+(?:[.,\s]\d+)*)\s*([KMB]?)/i);
  if (!m) return 0;
  const multi: Record<string, number> = { "": 1, K: 1e3, M: 1e6, B: 1e9 };
  const suf = m[2].toUpperCase();
  let num = m[1];
  // 带 K/M/B 时逗号当小数点（1,2M）；不带时逗号/空格当千分位（1 234）
  num = suf ? num.replace(/[,\s]/g, ".").replace(/\.+$/, "") : num.replace(/[.,\s]/g, "");
  const v = Number(num);
  return Number.isFinite(v) ? v * (multi[suf] ?? 1) : 0;
}

const VIEW_RE =
  /(\d[\d.,\s]*\s*[KMB]?)\s*(vues|views|次觀看|次观看|觀看次數|观看次数|回視聴|Aufrufe|vistas|visualizaciones|visualizações)/i;

export type PopularRow = { views: string; viewsNum: number; title: string; id: string };

// 从镜像页的 Markdown 里抠出每条视频：标题链接后面紧跟着的那处播放量就是它的。
export function parsePopularMarkdown(md: string): PopularRow[] {
  const out: PopularRow[] = [];
  const seen = new Set<string>();
  const linkRe =
    /\[([^\]\n]{4,300})\]\((https?:\/\/[^)\s]*watch\?v=([A-Za-z0-9_-]{11})[^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(md))) {
    const url = m[2];
    const id = m[3];
    // 跳过「Switch Invidious Instance / 换实例」「Watch on YouTube」这类同一个视频的旁链
    if (seen.has(id) || /youtube\.com|redirect\.|\.youtube\./i.test(url)) continue;
    // 标题链接后面紧跟着的就是这条视频自己的播放量（在下一个视频条目之前）
    const seg = md.slice(m.index + m[0].length, m.index + m[0].length + 800);
    const vm = seg.match(VIEW_RE);
    if (!vm) continue;
    seen.add(id);
    out.push({
      views: vm[1].replace(/\s+/g, " ").trim(),
      viewsNum: parseNum(vm[1]),
      title: m[1].replace(/\\/g, "").trim().slice(0, 90),
      id,
    });
  }
  return out;
}

async function resolveChannelId(channel: string): Promise<string> {
  const direct = channel.match(/UC[A-Za-z0-9_-]{22}/);
  if (direct) return direct[0];

  // 取出 @handle：可能传的是频道页网址，也可能直接是 @handle 或频道名
  let handle = "";
  try {
    if (/^https?:\/\//i.test(channel)) {
      const seg = new URL(channel).pathname.split("/").filter(Boolean)[0] ?? "";
      if (seg.startsWith("@")) handle = seg;
    }
  } catch {
    /* 不是网址，当 handle 处理 */
  }
  if (!handle) {
    const at = channel.match(/@([A-Za-z0-9_.-]{2,60})/);
    handle = at ? `@${at[1]}` : `@${channel.replace(/\s+/g, "")}`;
  }

  // 频道页本身是 JS 渲染的，用 Firecrawl 抓一份，频道 ID 藏在 metadata 里
  const { metadata } = await firecrawlScrapeData(`https://www.youtube.com/${handle}`, 20000);
  const id = JSON.stringify(metadata ?? {}).match(/UC[A-Za-z0-9_-]{22}/)?.[0];
  if (!id) throw new Error(`没拿到频道 ID（${handle}），换个写法传频道 ID（UC 开头的 24 位）`);
  return id;
}

export const channelTopTool: Tool = {
  name: "channel_top",
  description:
    "查一个视频频道（YouTube）按播放量从高到低排行的视频榜，返回播放量最高的几条：播放量 | 标题 | 链接。适用于「某频道播放量最高的视频是哪一个/讲了什么领域」这类问题。channel 传频道 @handle（形如 @xxx）、频道页地址或频道 ID。",
  parameters: {
    type: "object",
    properties: {
      channel: { type: "string", description: "频道 @handle、频道页网址或频道 ID（UC 开头）" },
      limit: { type: "number", description: "返回前几条，默认 8，最多 15" }
    },
    required: ["channel"]
  },
  timeoutMs: 50000,
  async run(args) {
    const channel = String(args.channel ?? "").trim();
    if (!channel) throw new Error("缺少 channel 参数");
    const id = await resolveChannelId(channel);
    const base = mirrorBase();
    const { markdown } = await firecrawlScrapeData(
      `${base}/channel/${id}/videos?sort_by=popular`,
      25000
    );
    const rows = parsePopularMarkdown(markdown);
    if (!rows.length) throw new Error(`镜像页（${base}）里没解析到视频列表，换个频道或稍后再试`);
    rows.sort((a, b) => b.viewsNum - a.viewsNum);
    const n = Math.max(1, Math.min(Number(args.limit ?? 8) || 8, 15));
    const top = rows.slice(0, n);
    const body = top
      .map((r, i) => `${i + 1}. ${r.views} | ${r.title} | https://www.youtube.com/watch?v=${r.id}`)
      .join("\n");
    return `[频道 ${id} 按播放量排序（公开镜像页），抓到 ${rows.length} 条，播放量前 ${top.length}：]\n${body}`;
  }
};

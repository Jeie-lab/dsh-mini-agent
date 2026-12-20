// 把「字节 → 字符串」和「HTML → 正文」两件事单独放这里，方便单测。
// 以前直接用 res.text()，默认按 UTF-8 解，碰到 GBK/GB2312 的中文站会整页乱码。

const CHARSET_ALIAS: Record<string, string> = {
  gb2312: "gb18030",
  gbk: "gb18030",
  "x-gbk": "gb18030",
  gb_2312: "gb18030",
  big5: "big5",
  "x-big5": "big5",
  utf8: "utf-8"
};

function normalizeCharset(raw: string): string {
  const c = raw.trim().toLowerCase().replace(/^["']|["']$/g, "");
  return CHARSET_ALIAS[c] ?? c;
}

// 从响应头里取 charset
function headerCharset(contentType: string): string {
  const m = /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(contentType);
  return m ? normalizeCharset(m[1]) : "";
}

// 从页面头部的 <meta> 里取 charset（两种写法都常见）
function metaCharset(buf: Buffer): string {
  const head = buf.subarray(0, 4096).toString("latin1").toLowerCase();
  const m = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  return m ? normalizeCharset(m[1]) : "";
}

export function decodeBody(buf: Buffer, contentType = ""): string {
  // BOM 优先
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(buf.subarray(3));
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buf.subarray(2));
  }

  const cs = headerCharset(contentType) || metaCharset(buf) || "utf-8";
  try {
    return new TextDecoder(cs).decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

function codePoint(n: number): string {
  try {
    return String.fromCodePoint(n);
  } catch {
    return " ";
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => codePoint(Number(d)))
    .replace(/&amp;/gi, "&");
}

const DOC_EXT = /\.(pdf|docx?|xlsx?|pptx?|txt|csv)$/i;

// 栏目/列表入口链接：很多官网首页只给导航文字，抓不到列表页就没法进栏目去翻。
// 只认同域、文字是导航类词的链接（不认具体站名），给模型一条从首页走进栏目的路。
const NAV_STRONG = /通知|公告|列表|更多|新闻|动态|公示/;
const NAV_WEAK = /栏目|资讯|教务|教学|学工|团委|党建|科研|招生|就业|培养|本科生|研究生|信息公开|活动|会议|讲座|招聘|招标|概况/;

export function siteLinks(html: string, baseUrl: string, max = 16): string[] {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return [];
  }
  const strong: string[] = [];
  const weak: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (strong.length + weak.length >= max * 2) break;
    let abs: URL;
    try {
      abs = new URL(decodeEntities(m[1].trim()), baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(abs.protocol) || abs.host !== base.host) continue;
    const label = m[2]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (label.length < 2 || label.length > 24) continue;
    const isStrong = NAV_STRONG.test(label);
    if (!isStrong && !NAV_WEAK.test(label)) continue;
    abs.hash = "";
    const u = abs.toString();
    if (seen.has(u) || u === base.toString()) continue;
    seen.add(u);
    (isStrong ? strong : weak).push(`· ${label} ${u}`);
  }
  return [...strong, ...weak].slice(0, max);
}

// 页内图片直链：榜单、截图、图表的信息只在图里，正文文字看不到。
// 从原始 HTML/JSON 里找图片地址（兼容 // 开头和 JSON 里 \/ 转义的写法），给模型一条「看到图」的路。
// 图标、头像、二维码这类站点装饰图不算内容，跳过。
const IMG_SKIP =
  /favicon|logo|icon|avatar|qrcode|erweima|sprite|blank|spacer|placeholder|header_bg|\/static\/|\/wap\/|\/crop\.|\/default\/|default_\d/i;

export function imageLinks(html: string, baseUrl: string, max = 6): string[] {
  try {
    new URL(baseUrl);
  } catch {
    return [];
  }
  const flat = html.replace(/\\\//g, "/");
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /(?:https?:)?\/\/[^\s"'<>)]+?\.(?:jpe?g|png|webp|gif|bmp)(?:\?[^\s"'<>)]*)?/gi;
  for (const m of flat.matchAll(re)) {
    let raw = m[0].replace(/&amp;/gi, "&");
    if (raw.startsWith("//")) raw = "https:" + raw;
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    if (IMG_SKIP.test(u.pathname)) continue;
    u.hash = "";
    const s = u.toString();
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

// 新闻里提一句「根据公告」，链接却挂在「公告」两个字上；
// 直接去标签的话，模型只看到文字拿不到地址，没法顺着去读原文 PDF。
function keepDocLinks(html: string, baseUrl: string): string {
  const seen = new Set<string>();
  return html.replace(
    /<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (whole, href: string, inner: string) => {
      let abs: URL;
      try {
        abs = new URL(decodeEntities(href.trim()), baseUrl);
      } catch {
        return whole;
      }
      if (!/^https?:$/.test(abs.protocol) || !DOC_EXT.test(abs.pathname)) return whole;

      const label = inner
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
      const u = abs.toString();
      if (seen.has(u) || seen.size >= 8) return label || "文件";
      seen.add(u);
      return `${label || "文件"} [${u}]`;
    }
  );
}

const MAX_TABLE_ROWS = 80;
const MAX_CELL_CHARS = 200;

function cellText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[\s\u3000]+/g, " ")
    .trim()
    .slice(0, MAX_CELL_CHARS);
}

// 统计类的题常要读网页里的表格。以前直接去标签，单元格之间只剩空格，
// 列和列对不上，数字和表头分不清。这里把像样的数据表转成一行一行的「| 格 | 格 |」。
// 只有一行、或只有一列的布局表不转，避免老式页面整页变成一列碎词。
function renderTable(block: string): string | null {
  const rows: string[][] = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let tr: RegExpExecArray | null;
  while ((tr = trRe.exec(block))) {
    const cells: string[] = [];
    const cellRe = /<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let c: RegExpExecArray | null;
    while ((c = cellRe.exec(tr[1]))) {
      const span = Number(/colspan\s*=\s*["']?(\d+)/i.exec(c[2])?.[1] ?? 1);
      cells.push(cellText(c[3]));
      for (let i = 1; i < Math.min(span, 20); i++) cells.push("");
    }
    if (cells.some((x) => x)) rows.push(cells);
  }
  if (rows.length < 2) return null;
  const width = Math.max(...rows.map((r) => r.length));
  if (width < 2) return null;

  const shown = rows.slice(0, MAX_TABLE_ROWS);
  const lines = shown.map((r) => {
    const cells = r.slice();
    while (cells.length < width) cells.push("");
    return "| " + cells.join(" | ") + " |";
  });
  if (rows.length > MAX_TABLE_ROWS) lines.push(`（表格共 ${rows.length} 行，只列了前 ${MAX_TABLE_ROWS} 行）`);
  return lines.join("\n");
}

// 先把表格换成占位符，其余正文照旧去标签，最后再把占位符还原成表格文字。
// 从最内层开始匹配，嵌套表的内层也能保住。
function protectTables(html: string): { html: string; tables: string[] } {
  const tables: string[] = [];
  let out = html;
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    out = out.replace(/<table\b((?:(?!<table\b)[\s\S])*?)<\/table>/gi, (m) => {
      const t = renderTable(m);
      if (!t) return m;
      changed = true;
      tables.push(t);
      return `\n\u0000T${tables.length - 1}\u0000\n`;
    });
    if (!changed) break;
  }
  return { html: out, tables };
}

export function strip(html: string, baseUrl = ""): string {
  const { html: bare, tables } = protectTables(html);
  const source = baseUrl ? keepDocLinks(bare, baseUrl) : bare;
  const withoutTags = source
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  let text = decodeEntities(withoutTags)
    .replace(/[ \t\u3000]+/g, " ")
    .replace(/\n{2,}/g, "\n");

  if (tables.length) {
    for (let i = 0; i < 4; i++) {
      if (!text.includes("\u0000T")) break;
      text = text.replace(/\u0000T(\d+)\u0000/g, (_, d: string) => `\n${tables[Number(d)]}\n`);
    }
    text = text.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  }
  return text;
}

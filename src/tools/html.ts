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

export function strip(html: string, baseUrl = ""): string {
  const source = baseUrl ? keepDocLinks(html, baseUrl) : html;
  const withoutTags = source
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return decodeEntities(withoutTags)
    .replace(/[ \t\u3000]+/g, " ")
    .replace(/\n{2,}/g, "\n");
}

import { chat } from "../core/llm";

// 看图片：把图片以 data URI 随消息发给模型端点（和主循环同一个模型、同一套代理），
// 让模型直接看图说话。OCR 认不出字的纯图形（骰子、示意图、榜单截图、折线图）靠这一步。
const MAX_BYTES = 6 * 1024 * 1024;
const DL_MS = 12000;
const ASK_MS = 20000;

const ASK =
  "这张图片是题目附带的。请只看图说话：先用一句话给出与答题直接相关的结论（图中是什么、数量、图中文字或数字、图表读数等），再简要列出依据；看不清或图里没有文字就直说，不要猜。";

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label}超时`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

async function requestImage(
  url: string,
  referer?: string
): Promise<{ status: number; ok: boolean; mime: string; buf: Buffer }> {
  const ctrl = new AbortController();
  const kill = setTimeout(() => ctrl.abort(), DL_MS);
  try {
    const headers: Record<string, string> = { "user-agent": UA };
    if (referer) headers.referer = referer;
    const res = await fetch(url, { signal: ctrl.signal, headers });
    if (res.status === 401 || res.status === 403) {
      try {
        await res.body?.cancel();
      } catch {
        /* 释放失败不影响重试 */
      }
      return { status: res.status, ok: false, mime: "", buf: Buffer.alloc(0) };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const mime = ct.startsWith("image/") ? ct : "image/png";
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, ok: true, mime, buf };
  } finally {
    clearTimeout(kill);
  }
}

export async function downloadImage(url: string): Promise<{ buf: Buffer; mime: string }> {
  if (!/^https?:\/\//.test(url)) throw new Error("地址必须以 http 或 https 开头");
  try {
    let r = await requestImage(url);
    // 有些图床直接外站请求会回 401/403，带上图源站点自己的 Referer 再试一次
    if (r.status === 401 || r.status === 403) {
      r = await requestImage(url, new URL(url).origin + "/");
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { buf: r.buf, mime: r.mime };
  } catch (e) {
    throw new Error(`下载图片失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function describeImageData(buf: Buffer, mime = "image/png"): Promise<string> {
  if (buf.length > MAX_BYTES) throw new Error(`图片太大（${(buf.length / 1048576).toFixed(1)}MB）`);
  const msg = await withTimeout(
    chat([
      {
        role: "user",
        content: [
          { type: "text", text: ASK },
          { type: "image_url", image_url: { url: `data:${mime};base64,${buf.toString("base64")}` } }
        ]
      }
    ]),
    ASK_MS,
    "看图"
  );
  const text = String((msg as any).content ?? "").trim();
  if (!text) throw new Error("看图模型返回为空");
  return text.slice(0, 1500);
}

export async function describeImage(url: string): Promise<string> {
  const { buf, mime } = await downloadImage(url);
  return describeImageData(buf, mime);
}

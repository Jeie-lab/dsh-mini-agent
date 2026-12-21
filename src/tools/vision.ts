import { chat } from "../core/llm";
import { spawnSync } from "node:child_process";

// 看图片：把图片以 data URI 随消息发给模型端点（和主循环同一个模型、同一套代理），
// 让模型直接看图说话。OCR 认不出字的纯图形（骰子、示意图、榜单截图、折线图）靠这一步。
const MAX_BYTES = 6 * 1024 * 1024;
const DL_MS = 12000;
const ASK_MS = 45000;

// 图表题（折线图/柱状图）光问「图里是什么」读不准单个刻度，
// 让它先认出坐标轴、再按刻度逐系列列表、最后说清交叉和高低，最后一段才是能直接用来答题的。
// 没有坐标轴的图仍走原来那套一句话结论。
const ASK =
  "这张图可能是一道题的线索。先看图里有没有坐标轴（折线图、柱状图、散点图这类数据图表）。" +
  "如果是有坐标轴的图表：第一，用一两句写明标题、横轴和纵轴各是什么、刻度范围、图例每个颜色或线型代表哪个系列；" +
  "第二，按横轴上每个整数刻度，逐个系列读出数值，写成「刻度: 系列A 数值 / 系列B 数值」，没标点就按线的位置估读，看不清写 ?；" +
  "第三，写明两线交叉位置、谁在哪段高、最高最低这类关键关系。只照图直说，不要猜。" +
  "如果图里没有坐标轴：用一句话说清图中是什么、有哪些文字或数字，再简要列依据。看不清就直说。";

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

// 小图（折线图、小截图）在模型眼里刻度挤在一起，读点容易偏；最长边 ≤700 像素的图先用 Pillow 放大 3 倍再发。
// Pillow 不在或处理失败就原样发，不影响看图。
const UPSCALE_PY = [
  "import sys, io",
  "from PIL import Image",
  "im = Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB')",
  "w, h = im.size",
  "if max(w, h) > 700:",
  "    sys.exit(3)",
  "im = im.resize((w * 3, h * 3), Image.LANCZOS)",
  "out = io.BytesIO()",
  "im.save(out, 'PNG')",
  "sys.stdout.buffer.write(out.getvalue())",
].join("\n");

function upscaleIfSmall(buf: Buffer, mime: string): { buf: Buffer; mime: string } {
  try {
    const r = spawnSync("python3", ["-I", "-c", UPSCALE_PY], {
      input: buf,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 8000,
    });
    if (r.status === 0 && r.stdout && r.stdout.length > 100) {
      return { buf: Buffer.from(r.stdout), mime: "image/png" };
    }
  } catch {
    /* 放大失败就用原图 */
  }
  return { buf, mime };
}

export async function describeImageData(_buf: Buffer, _mime = "image/png"): Promise<string> {
  const { buf, mime } = upscaleIfSmall(_buf, _mime);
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
  return text.slice(0, 2400);
}

export async function describeImage(url: string): Promise<string> {
  const { buf, mime } = await downloadImage(url);
  return describeImageData(buf, mime);
}

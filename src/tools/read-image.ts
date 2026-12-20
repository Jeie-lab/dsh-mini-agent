import type { Tool } from "./types";
import { execFile } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { downloadImage, describeImageData } from "./vision";

export const readImageTool: Tool = {
  name: "read_image",
  description:
    "读取一张图片：OCR 认图中文字，同时用视觉模型看图（画面内容、物体数量、图表读数等）。当题目带图片附件、榜单截图、折线图，或链接指向图片、你需要知道图上写了什么或画了什么时用它。url 必须是 http/https 开头的图片地址，返回可能有少量错字，关键信息请结合上下文判断。",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "图片地址，必须以 http 或 https 开头" }
    },
    required: ["url"]
  },
  timeoutMs: 30000,
  async run(args) {
    const url = String(args.url ?? "");
    if (!/^https?:\/\//.test(url)) throw new Error("地址必须以 http 或 https 开头");

    const { buf, mime } = await downloadImage(url);

    const dir = path.join(process.cwd(), "tmp");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `img-${Date.now()}`);
    writeFileSync(file, buf);

    const ocrP = new Promise<string>((resolve, reject) => {
      execFile(
        "tesseract",
        [file, "stdout", "-l", "chi_sim+eng"],
        { timeout: 20000, maxBuffer: 2 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err && !stdout) {
            reject(new Error(`OCR 失败：${String(stderr || err.message).slice(0, 200)}`));
            return;
          }
          resolve(String(stdout ?? ""));
        }
      );
    }).finally(() => {
      try {
        rmSync(file, { force: true });
      } catch {
        /* 清理失败不影响结果 */
      }
    });

    const useVision = process.env.VISION !== "0";
    const [ocrR, visR] = await Promise.allSettled([
      ocrP,
      useVision ? describeImageData(buf, mime) : Promise.reject(new Error("VISION=0 已关闭"))
    ]);

    const clean =
      ocrR.status === "fulfilled"
        ? ocrR.value.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
        : "";
    const vis = visR.status === "fulfilled" ? visR.value : "";
    const hasOcr = clean.length >= 2;

    if (!hasOcr && !vis) {
      const oe =
        ocrR.status === "rejected"
          ? ocrR.reason instanceof Error
            ? ocrR.reason.message
            : String(ocrR.reason)
          : "没识别出文字，可能是纯图形或无字图片";
      const ve =
        visR.status === "rejected"
          ? visR.reason instanceof Error
            ? visR.reason.message
            : String(visR.reason)
          : "为空";
      throw new Error(`${oe}；看图也没成功（${ve}）`);
    }

    const parts: string[] = [];
    if (vis) parts.push(`【看图】${vis}`);
    if (hasOcr) parts.push(`[图片识别 ${clean.length} 字]\n${clean.slice(0, 2000)}`);
    const tag = vis && hasOcr ? "OCR+看图" : vis ? "仅看图" : "仅 OCR";
    return `[图片识别结果（${tag}）]\n${parts.join("\n")}`;
  }
};

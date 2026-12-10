import type { Tool } from "./types";
import { execFile } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

export const readImageTool: Tool = {
  name: "read_image",
  description:
    "读取一张图片里的文字（OCR）。当题目带图片附件、索引卡、截图、图表，你需要知道图上写了什么时用它。url 必须是 http/https 开头的图片地址。返回识别出的文字，可能有少量错字，关键信息请结合上下文判断。",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "图片地址，必须以 http 或 https 开头" }
    },
    required: ["url"]
  },
  async run(args) {
    const url = String(args.url ?? "");
    if (!/^https?:\/\//.test(url)) throw new Error("地址必须以 http 或 https 开头");

    const dir = path.join(process.cwd(), "tmp");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `img-${Date.now()}`);

    let buf: Buffer;
    try {
      const res = await fetch(url, {
        headers: {
          "user-agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
        }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      buf = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      throw new Error(`下载图片失败：${e instanceof Error ? e.message : String(e)}`);
    }

    writeFileSync(file, buf);

    let raw = "";
    try {
      raw = await new Promise<string>((resolve, reject) => {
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
      });
    } finally {
      try {
        rmSync(file, { force: true });
      } catch {
        /* 清理失败不影响结果 */
      }
    }

    const clean = raw.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    if (clean.length < 2) throw new Error("这张图里没识别出文字，可能是纯图形或无字图片");
    return `[图片识别 ${clean.length} 字]\n${clean.slice(0, 2000)}`;
  }
};

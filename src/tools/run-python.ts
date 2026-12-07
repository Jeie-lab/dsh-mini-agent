import type { Tool } from "./types";
import { execFile } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

export const runPythonTool: Tool = {
  name: "run_python",
  description:
    "执行一段 Python 3 代码并返回运行输出。适合需要实时数值、批量请求、计算或排序的任务：例如调用公开接口取当前数据、一次查询多个地址、对结果排序取前几名。只能用标准库（urllib、json、re 等），没有 requests 和 pandas。可以联网。单次限时 10 秒，只打印结论，不要把整页原始数据打出来。",
  parameters: {
    type: "object",
    properties: {
      code: {
        type: "string",
        description: "要执行的 Python 3 代码，用 print 输出结果。只能用标准库。",
      },
    },
    required: ["code"],
  },
  async run(args) {
    const code = String(args.code ?? "");
    if (!code.trim()) throw new Error("代码为空");

    const dir = path.join(process.cwd(), "tmp");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `run-${Date.now()}.py`);
    writeFileSync(file, code, "utf8");

    return await new Promise<string>((resolve, reject) => {
      execFile(
        "python3",
        [file],
        { timeout: 10000, maxBuffer: 1024 * 1024, cwd: dir },
        (err, stdout, stderr) => {
          try {
            rmSync(file, { force: true });
          } catch {
            /* 清理失败不影响结果 */
          }

          const out = String(stdout ?? "").trim();
          const errText = String(stderr ?? "").trim();

          if (err && !out) {
            reject(new Error(`执行失败：${errText || err.message}`));
            return;
          }
          if (out.length > 4000) {
            resolve(`${out.slice(0, 4000)}\n…（输出过长已截断，实际 ${out.length} 字）`);
            return;
          }
          resolve(errText ? `${out}\n\n[stderr]\n${errText.slice(0, 600)}` : out || "（无输出）");
        }
      );
    });
  },
};

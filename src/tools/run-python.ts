import type { Tool } from "./types";
import { execFile } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

// 平台随机出题，agent 自己写的代码不能有碰本机文件的能力。
// 这个工具只做「联网取数 + 计算」：写文件、删文件、起子进程、动态执行一律拒掉。
const DANGER: Array<[RegExp, string]> = [
  [
    /\bos\s*\.\s*(?:remove|unlink|rmdir|removedirs|rename|renames|replace|chmod|chown|truncate|system|popen|exec\w*|spawn\w*|fork|kill|putenv)\b/,
    "文件或进程操作"
  ],
  [/\bshutil\b/, "文件操作"],
  [/\bsubprocess\b|\bpty\b|\bmultiprocessing\b/, "子进程"],
  [/\btempfile\b|\bwebbrowser\b|\burlretrieve\b/, "本机资源访问"],
  [
    /\b(?:io\s*\.\s*)?open\s*\([^)]*,\s*(?:mode\s*=\s*)?["'](?:w|a|x|r\+|w\+|a\+|wb|ab|xb|w\+b|r\+b)["']/,
    "写入文件"
  ],
  [/\.\s*(?:unlink|rmdir|write_text|write_bytes|touch|mkdir|chmod)\s*\(/, "文件操作"],
  [/\b(?:eval|exec|__import__)\s*\(/, "动态执行代码"]
];

function guard(code: string) {
  for (const [re, what] of DANGER) {
    if (re.test(code)) {
      throw new Error(
        `代码里有${what}，已拒绝执行。本工具只用于联网取数和计算，不能读写或删除本机文件，也不能起子进程。`
      );
    }
  }
}

export const runPythonTool: Tool = {
  name: "run_python",
  description:
    "执行一段 Python 3 代码并返回运行输出。适合需要实时数值、批量请求、计算或排序的任务：例如调用公开接口取当前数据、一次查询多个地址、对结果排序取前几名。只能用标准库（urllib、json、re 等），没有 requests 和 pandas。可以联网。不能读写本机文件、不能起子进程。单次限时 10 秒。只打印你要的结论：接口返回 JSON 时先用 json.loads 解析、取出目标字段再 print，不要把原始响应截前几百个字直接打印（字段往往落在后面，会被截掉）。",
  parameters: {
    type: "object",
    properties: {
      code: {
        type: "string",
        description: "要执行的 Python 3 代码，用 print 输出结果。只能用标准库。"
      }
    },
    required: ["code"]
  },
  async run(args) {
    const code = String(args.code ?? "");
    if (!code.trim()) throw new Error("代码为空");
    guard(code);

    const dir = path.join(process.cwd(), "tmp");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.py`);
    writeFileSync(file, code, "utf8");

    // HOME / TMPDIR 都指到 tmp 里，就算误用临时目录也落在这儿，够不着项目其他文件。
    const env = { ...process.env, HOME: dir, TMPDIR: dir, TMP: dir, TEMP: dir };

    return await new Promise<string>((resolve, reject) => {
      execFile(
        "python3",
        ["-I", file],
        { timeout: 10000, maxBuffer: 1024 * 1024, cwd: dir, env },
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
  }
};

import { fetchWebTool } from "../tools/fetch-web";
import { fetchListTool } from "../tools/fetch-list";
import { webSearchTool } from "../tools/web-search";
import { imageSearchTool } from "../tools/image-search";
import { runPythonTool } from "../tools/run-python";

import { readImageTool } from "../tools/read-image";
import { channelTopTool } from "../tools/channel-top";

import type { Tool } from "../tools/types";

export const tools: Tool[] = [fetchWebTool, fetchListTool, webSearchTool, imageSearchTool, runPythonTool, readImageTool, channelTopTool];

export const toolSchemas = tools.map((t) => ({
  type: "function" as const,
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters
  }
}));

const TIMEOUT_MS = 12000;
const cache = new Map<string, string>();
const fails = new Map<string, number>();

function failKey(name: string, args: any) {
  if (typeof args.url === "string") {
    try {
      return `${name}:${new URL(args.url).host}`;
    } catch {
      /* 不是合法网址，退回按参数记 */
    }
  }
  return `${name}:${JSON.stringify(args)}`;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) =>
      setTimeout(() => rej(new Error(`超时 ${ms / 1000} 秒`)), ms)
    )
  ]);
}

export async function runTool(name: string, args: any): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return `未知工具：${name}`;

  const key = `${name}:${JSON.stringify(args)}`;
  const cached = cache.get(key);
  if (cached) return `[缓存命中] ${cached}`;

  const fk = failKey(name, args);
  if ((fails.get(fk) ?? 0) >= 2) {
    return `❌ ${fk} 已连续失败两次，跳过。换一个来源或换一组关键词。`;
  }

  try {
    const out = await withTimeout(tool.run(args), tool.timeoutMs ?? TIMEOUT_MS);
    if (cache.size > 100) cache.clear();
    cache.set(key, out);
    return out;
  } catch (e) {
    fails.set(fk, (fails.get(fk) ?? 0) + 1);
    const msg = e instanceof Error ? e.message : String(e);
    return `❌ ${name} 失败：${msg}`;
  }
}

export function schemasFor(names: string[]) {
  return toolSchemas.filter((s) => names.includes(s.function.name));
}

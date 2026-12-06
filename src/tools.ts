import { fetchWebTool } from "./tool-fetch";
import { webSearchTool } from "./tool-search";
import type { Tool } from "./tool-types";

export const tools: Tool[] = [fetchWebTool, webSearchTool];

export const toolSchemas = tools.map((t) => ({
  type: "function" as const,
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters
  }
}));

export async function runTool(name: string, args: any): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return `未知工具：${name}`;
  try {
    return await tool.run(args);
  } catch (e) {
    return `工具执行失败：${e instanceof Error ? e.message : String(e)}`;
  }
}

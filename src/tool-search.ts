import type { Tool } from "./tool-types";
import { searchAll } from "./search/merge";

export const webSearchTool: Tool = {
  name: "web_search",
  description:
    "联网搜索。用户问最新消息、问某件事是不是真的、问陌生的名词或人物、需要外部资料才能回答时用。同时查两个后端，合并去重后返回最相关的 3 条（标题 + 摘要 + 链接），不含全文",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "搜索关键词" }
    },
    required: ["query"]
  },
  async run(args) {
    return await searchAll(args.query, 3);
  }
};

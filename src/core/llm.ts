import "dotenv/config";
import OpenAI from "openai";

let client = new OpenAI({
  baseURL: process.env.MODEL_BASEURL ?? "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY
});

let model = process.env.MODEL ?? "deepseek-v4-flash";

// 跑分时由外层入口注入平台给的地址和临时凭据；
// 不传就一直用 .env 里那套，平时照旧。
export function configure(opts: { baseURL?: string; apiKey?: string; model?: string }) {
  if (opts.baseURL && opts.apiKey) {
    client = new OpenAI({ baseURL: opts.baseURL, apiKey: opts.apiKey });
  }
  if (opts.model) model = opts.model;
}

export async function chat(messages: any[], tools?: any[]) {
  const body: any = { model, messages, temperature: 0 };
  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const res = await client.chat.completions.create(body);
  return res.choices[0].message;
}

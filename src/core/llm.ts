import "dotenv/config";
import OpenAI from "openai";
import { ProxyAgent, fetch as undiciFetch } from "undici";

// 平台跑分时会把 HTTP(S)_PROXY 和临时 CA 交给子进程，
// 模型请求必须走这个代理，否则预检判为「未验证模型链路」。
// Node 22 不认 NODE_USE_ENV_PROXY，所以这里手动给 SDK 套上。
// 只影响模型调用，搜索和抓网页照旧走直连。
function buildProxyFetch(): typeof fetch | undefined {
  const raw = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || "";
  if (!raw) return undefined;

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }

  const token = u.username
    ? "Basic " +
      Buffer.from(
        `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`
      ).toString("base64")
    : undefined;

  u.username = "";
  u.password = "";

  const agent = new ProxyAgent({ uri: u.toString(), ...(token ? { token } : {}) });

  return ((input: any, init: any = {}) =>
    undiciFetch(input, { ...init, dispatcher: agent })) as unknown as typeof fetch;
}

const proxyFetch = buildProxyFetch();

let client = new OpenAI({
  baseURL: process.env.MODEL_BASEURL ?? "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY,
  ...(proxyFetch ? { fetch: proxyFetch } : {})
});

let model = process.env.MODEL ?? "deepseek-v4-flash";

// 跑分时由外层入口注入平台给的地址和临时凭据；
// 不传就一直用 .env 里那套，平时照旧。
export function configure(opts: { baseURL?: string; apiKey?: string; model?: string }) {
  if (opts.baseURL && opts.apiKey) {
    client = new OpenAI({
      baseURL: opts.baseURL,
      apiKey: opts.apiKey,
      ...(proxyFetch ? { fetch: proxyFetch } : {})
    });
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

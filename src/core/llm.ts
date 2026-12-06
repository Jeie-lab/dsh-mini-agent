import "dotenv/config";
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY
});

export async function chat(messages: any[], tools?: any[]) {
  const body: any = { model: "deepseek-v4-flash", messages };
  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const res = await client.chat.completions.create(body);
  return res.choices[0].message;
}

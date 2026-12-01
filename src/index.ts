import "dotenv/config";
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY
});

async function main() {
  const res = await client.chat.completions.create({
    model: "deepseek-v4-flash",
    messages: [{ role: "user", content: "你好，用一句话介绍一下你自己" }]
  });

  console.log(res.choices[0].message.content);
}

main();
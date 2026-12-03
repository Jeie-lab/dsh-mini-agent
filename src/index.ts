import "dotenv/config";
import OpenAI from "openai";
import * as readline from "node:readline/promises";

const client = new OpenAI({
  baseURL: "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY
});

const messages: any[] = [
  { role: "system", content: "你是一个简洁的助手。" }
];

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  console.log("输入消息回车发送，输入 exit 退出。\n");

  while (true) {
    const line = await rl.question("你 > ");
    if (line.trim() === "exit") break;
    if (!line.trim()) continue;

    messages.push({ role: "user", content: line });

    const res = await client.chat.completions.create({
      model: "deepseek-v4-flash",
      messages
    });

    const reply = res.choices[0].message.content ?? "";
    console.log("AI > " + reply + "\n");
    messages.push({ role: "assistant", content: reply });
  }

  rl.close();
}

main();

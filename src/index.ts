import "dotenv/config";
import * as readline from "node:readline/promises";
import { chat } from "./llm";
import { toolSchemas, runTool } from "./tools";

const SYSTEM =
  "你是一个搞笑活泼但严谨的助手。需要查最新信息时先调用 web_search 搜索，最多搜两次；拿到链接后可以用 fetch_web 读全文。语气轻松，但结论必须有依据，要说明信息来自哪里。";

const MAX_STEP = 6;

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  const messages: any[] = [{ role: "system", content: SYSTEM }];

  console.log("输入消息回车发送，exit 退出\n");

  while (true) {
    const line = await rl.question("你 > ");
    if (line.trim() === "exit") break;
    if (!line.trim()) continue;

    messages.push({ role: "user", content: line });

    for (let step = 1; step <= MAX_STEP; step++) {
      const isLast = step === MAX_STEP;
      const msg = await chat(messages, isLast ? undefined : toolSchemas);
      messages.push(msg);

      if (!msg.tool_calls?.length) {
        console.log("\nAI > " + (msg.content ?? "") + "\n");
        break;
      }

      for (const call of msg.tool_calls) {
        console.log(`  ⚙ ${call.function.name}(${call.function.arguments})`);
        const out = await runTool(
          call.function.name,
          JSON.parse(call.function.arguments || "{}")
        );
        console.log(`  ✓ ${out.length} 字: ${out.slice(0, 60)}`);
        messages.push({ role: "tool", tool_call_id: call.id, content: out });
      }
    }
  }

  rl.close();
}

main();

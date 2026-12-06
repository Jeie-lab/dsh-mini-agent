import "dotenv/config";
import * as readline from "node:readline/promises";
import chalk from "chalk";
import { chat } from "./llm";
import { toolSchemas, runTool } from "./tools";
import { trace } from "./trace";
import { renderMarkdown } from "./ui";
import { SYSTEM } from "./prompt";

const MAX_STEP = Number(process.env.MAX_STEP ?? 6);

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  const messages: any[] = [{ role: "system", content: SYSTEM }];

  console.log(chalk.green("🐣 小翻上线 · 会搜索、会翻网页、也会认怂"));
  console.log(chalk.gray("有问题就说，不想聊了输入 exit\n"));

  while (true) {
    const line = await rl.question(chalk.cyan("你 › "));
    if (line.trim() === "exit") {
      console.log(chalk.gray("溜了溜了 👋"));
      break;
    }
    if (!line.trim()) continue;

    trace("user", { text: line });
    messages.push({ role: "user", content: line });

    for (let step = 1; step <= MAX_STEP; step++) {
      const isLast = step === MAX_STEP;
      const msg = await chat(messages, isLast ? undefined : toolSchemas);
      messages.push(msg);

      if (!msg.tool_calls?.length) {
        console.log("\n" + chalk.green("🐣 小翻") + "\n");
        console.log(renderMarkdown(msg.content ?? "") + "\n");
        trace("assistant", { text: msg.content });
        break;
      }

      for (const call of msg.tool_calls) {
        console.log(
          chalk.gray(`  ⚙ ${call.function.name}(${call.function.arguments})`)
        );
        trace("tool_call", {
          name: call.function.name,
          args: call.function.arguments
        });
        const out = await runTool(
          call.function.name,
          JSON.parse(call.function.arguments || "{}")
        );
        console.log(chalk.gray(`  ✓ ${out.length} 字: ${out.slice(0, 50)}`));
        trace("tool_result", { name: call.function.name, chars: out.length });
        messages.push({ role: "tool", tool_call_id: call.id, content: out });
      }
    }
  }

  rl.close();
}

main();

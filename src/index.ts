import "dotenv/config";
import * as readline from "node:readline/promises";
import chalk from "chalk";
import { runTurn } from "./loop";
import { renderMarkdown } from "./ui";
import { SYSTEM } from "./prompt";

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

    await runTurn(messages, line, (e) => {
      if (e.type === "tool") {
        console.log(chalk.gray(`  ⚙ ${e.name}(${e.args})`));
      } else if (e.type === "result") {
        console.log(chalk.gray(`  ✓ ${e.chars} 字: ${e.preview}`));
      } else {
        console.log("\n" + chalk.green("🐣 小翻") + "\n");
        console.log(renderMarkdown(e.text) + "\n");
      }
    });
  }

  rl.close();
}

main();

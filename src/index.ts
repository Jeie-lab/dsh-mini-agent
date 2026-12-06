import "dotenv/config";
import * as readline from "node:readline/promises";
import chalk from "chalk";
import { Agent } from "./core/agent";
import { presetNames } from "./presets";
import { banner, renderMarkdown, rule, startSpinner } from "./ui";

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  let agent = new Agent();
  banner(agent.preset.name, agent.preset.tools, presetNames);
  rl.setPrompt(chalk.cyan("你 › "));
  rl.prompt();

  for await (const raw of rl) {
    const line = raw.trim();

    if (line === "exit" || line === "/exit") {
      console.log(chalk.gray("  溜了溜了 👋\n"));
      break;
    }
    if (!line) {
      rl.prompt();
      continue;
    }

    if (line.startsWith("/preset")) {
      const name = line.split(/\s+/)[1] ?? "";
      agent = new Agent(name);
      console.log("");
      banner(agent.preset.name, agent.preset.tools, presetNames);
      rl.prompt();
      continue;
    }

    let stop: (() => void) | null = null;
    const stopSpin = () => {
      if (stop) {
        stop();
        stop = null;
      }
    };

    await agent.run(line, (e) => {
      if (e.type === "thinking") {
        stopSpin();
        stop = startSpinner(e.label);
      } else if (e.type === "tool") {
        stopSpin();
        console.log(chalk.gray(`  ⚙ ${e.name}`) + chalk.gray(`(${e.args})`));
      } else if (e.type === "result") {
        stopSpin();
        console.log(chalk.gray(`  ✓ ${e.chars} 字: ${e.preview}`));
      } else {
        stopSpin();
        console.log("");
        console.log("  " + chalk.green("🐣 小翻"));
        console.log("");
        console.log(renderMarkdown(e.text).replace(/^/gm, "  "));
        console.log("");
        rule();
        console.log("");
      }
    });

    stopSpin();
    rl.prompt();
  }

  rl.close();
}

main();

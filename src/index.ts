import "dotenv/config";
import * as readline from "node:readline/promises";
import chalk from "chalk";
import { Agent } from "./core/agent";
import { presetNames } from "./presets";
import { banner, renderMarkdown, rule, startSpinner, answerHead } from "./ui";
import { runReport } from "./skills/report";

const INK = "#8fa396";
const DIM = "#8a8a8a";
const FAINT = "#5c5c5c";
const HAIR = "#3a3a3a";

// 模型偶尔会把调用标记写进正文（<｜｜DSML｜｜ ...>），
// 从第一个标记起全部截掉，前面的正常文字留下。
function cleanAnswer(s: string): string {
  const text = s ?? "";
  const cut = text.search(/<[｜|]/);
  return (cut >= 0 ? text.slice(0, cut) : text).replace(/\s+$/, "");
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let agent = new Agent();

  banner(agent.preset.name, agent.preset.tools, presetNames);
  rl.setPrompt(chalk.hex(DIM)("you › "));
  rl.prompt();

  for await (const raw of rl) {
    const line = raw.trim();

    if (line === "exit" || line === "/exit") {
      console.log(chalk.hex(HAIR)("  bye.\n"));
      break;
    }
    if (!line) {
      rl.prompt();
      continue;
    }
    if (line.startsWith("/preset")) {
      const name = line.split(/\s+/)[1] ?? "";
      agent = new Agent(name);
      banner(agent.preset.name, agent.preset.tools, presetNames);
      rl.prompt();
      continue;
    }
    if (line === "/report") {
      console.log("");
      await runReport((s) => console.log("  " + chalk.hex(FAINT)("·") + " " + chalk.hex(DIM)(s)));
      rl.prompt();
      continue;
    }

    let stop: (() => void) | null = null;
    let traceNo = 0;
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
        traceNo++;
        console.log(
          "  " +
            chalk.hex(INK)("·") +
            " " +
            chalk.hex("#c8c8c8")(e.name.replace(/_/g, "-")) +
            chalk.hex(FAINT)("  " + e.args.slice(0, 90))
        );
      } else if (e.type === "result") {
        stopSpin();
        console.log(
          "  " +
            chalk.hex(HAIR)("·") +
            " " +
            chalk.hex(FAINT)(`${e.name.replace(/_/g, "-")} · ${e.chars} 字`)
        );
      } else {
        stopSpin();
        answerHead("小翻");
        const text = cleanAnswer(e.text);
        if (text.length < 30) {
          console.log(
            "  " +
              chalk.hex(DIM)(
                `这题没查实。我拿到了 ${traceNo} 条线索，但拼不出结论——换个问法我再试一次？`
              )
          );
        } else {
          console.log(renderMarkdown(text).replace(/^/gm, "  "));
        }
        console.log("");
        console.log(
          chalk.hex(HAIR)(`  ${traceNo} 次工具调用 · logs/agent-${new Date().toISOString().slice(0, 10)}.log`)
        );
        console.log("");
        rule();
        console.log("");
        traceNo = 0;
      }
    });

    stopSpin();
    rl.prompt();
  }

  rl.close();
}

main();

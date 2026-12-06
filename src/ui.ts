import chalk from "chalk";

const RULE = "─".repeat(58);
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function banner(preset: string, tools: string[], presets: string[]) {
  console.log("");
  console.log("  " + chalk.cyan("╭" + "─".repeat(54) + "╮"));
  console.log(
    "  " + chalk.cyan("│") + chalk.bold(" 🐣 小翻 ") +
    chalk.gray(" 会搜索 · 会读网页 · 也会认怂") + chalk.cyan(" │")
  );
  console.log("  " + chalk.cyan("╰" + "─".repeat(54) + "╯"));
  console.log(chalk.gray(`  装配 ${preset}   工具 ${tools.join(" / ")}`));
  console.log(chalk.gray(`  切换 /preset ${presets.join(" | ")}    退出 exit`));
  console.log("");
}

export function startSpinner(label: string) {
  let i = 0;
  const timer = setInterval(() => {
    process.stdout.write(
      `\r  ${chalk.cyan(FRAMES[i++ % FRAMES.length])} ${chalk.gray(label)}   `
    );
  }, 80);

  return () => {
    clearInterval(timer);
    process.stdout.write("\r" + " ".repeat(64) + "\r");
  };
}

export function renderMarkdown(text: string): string {
  return text
    .replace(/\r/g, "")
    .replace(/^###\s+(.+)$/gm, (_, t) => chalk.bold.cyan("▎ " + t))
    .replace(/^##\s+(.+)$/gm, (_, t) => "\n" + chalk.bold.cyan("━━ " + t + " ━━"))
    .replace(/^#\s+(.+)$/gm, (_, t) => "\n" + chalk.bold.cyan("━━━ " + t + " ━━━"))
    .replace(/cr-emphasis:0([^*]+)cr-emphasis:1/g, (_, t) => chalk.bold(t))
    .replace(/`([^`]+)`/g, (_, t) => chalk.cyan(t))
    .replace(/^\s*[-•]\s+(.+)$/gm, (_, t) => "  • " + t)
    .replace(/^>\s+(.+)$/gm, (_, t) => chalk.gray("  │ " + t))
    .replace(/^---+$/gm, () => chalk.gray(RULE));
}

export function rule() {
  console.log(chalk.gray("  " + RULE));
}

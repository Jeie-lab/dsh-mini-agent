import chalk from "chalk";

export function renderMarkdown(text: string): string {
  return text
    .replace(/^### (.+)$/gm, (_, t) => chalk.bold.cyan("▎ " + t))
    .replace(/^## (.+)$/gm, (_, t) => "\n" + chalk.bold.cyan("━━ " + t + " ━━"))
    .replace(/^# (.+)$/gm, (_, t) => "\n" + chalk.bold.cyan("━━━ " + t + " ━━━"))
    .replace(/cr-emphasis:0(.+?)cr-emphasis:1/g, (_, t) => chalk.bold(t))
    .replace(/`([^`]+)`/g, (_, t) => chalk.cyan(t))
    .replace(/^- (.+)$/gm, (_, t) => "  • " + t)
    .replace(/^> (.+)$/gm, (_, t) => chalk.gray("  │ " + t))
    .replace(/^---+$/gm, () => chalk.gray("─".repeat(48)));
}

export const tagYou = chalk.cyan("你  ");
export const tagAI = chalk.green("🐣  ");
export const tagTool = chalk.gray;
export const tagErr = chalk.red;

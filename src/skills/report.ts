import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { chat } from "../core/llm";

const WRITER =
  "你是课程实验报告的撰写者。用第一人称、平实的中文写，像学生交代自己做过的事。不要排比，不要「首先其次最后」，不要空话，不写小标题，每节 500 到 700 字。只用素材里的事实和数字，缺的地方少说，不要编。";

const SECTIONS: [string, string][] = [
  ["一、实验目的及要求", "说清这个项目要做什么：命令行聊天、联网搜索、读网页、多后端融合、preset 装配、TUI、日志落盘。每条要求对应解决什么问题。"],
  ["二、实验原理与内容", "讲清 Agent 等于 Model 加 Harness 这条主线：工具协议怎么走、多后端怎么融合、preset 为什么能换装配、界面为什么与循环解耦。"],
  ["三、实验软硬件环境", "写硬件与软件清单，说明为什么选这套环境。"],
  ["四、实验过程（实验步骤、记录、数据、分析）", "按四个阶段讲推进：工具接入、多后端融合、preset 装配、TUI。每阶段说清遇到什么问题、怎么改的。"],
  ["五、测试/调试及实验结果分析", "写评测的题量与通过情况、一次搜索的去重数据、调试中的具体问题与改法。"],
  ["六、实验结论与体会", "写四条认识：工具化、交叉验证、装配、解耦。再写不足与下一步。"],
];

export async function runReport(onLog: (s: string) => void) {
  const brief = readFileSync("docs/brief.md", "utf8");
  mkdirSync("reports", { recursive: true });
  const out: string[] = [];

  for (let i = 0; i < SECTIONS.length; i++) {
    const [title, ask] = SECTIONS[i];
    onLog(`第 ${i + 1} 节 ${title} · 生成中`);
    const msg = await chat([
      { role: "system", content: WRITER },
      { role: "user", content: `【项目素材】\n${brief}\n\n【本次要求】写「${title}」。${ask}` },
    ]);
    const text = (msg.content ?? "").trim();
    out.push(`## ${title}\n\n${text}`);
    onLog(`第 ${i + 1} 节 ${title} · 完成 ${text.length} 字`);
  }

  const md = out.join("\n\n") + "\n";
  writeFileSync("reports/midterm.md", md, "utf8");
  onLog(`已写入 reports/midterm.md · 共 ${md.length} 字`);
}

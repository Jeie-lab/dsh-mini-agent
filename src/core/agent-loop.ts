import { chat } from "./llm";
import { runTool } from "./tools";
import type { Session } from "./session";

export type Ev =
  | { type: "thinking"; label: string }
  | { type: "tool"; name: string; args: string }
  | { type: "result"; name: string; chars: number; preview: string; text: string }
  | { type: "answer"; text: string };

type Opts = { schemas: any[]; maxStep: number };

// 步数不等于耗时：六步可能五秒，也可能三分钟。
// 所以另设一道按时间算的闸，可被 MAX_MS 覆盖。
const DEADLINE_MS = Number(process.env.MAX_MS ?? 45000);

// 最后一轮把工具收走后，得明确告诉它"该说话了"。
// 超时那种是被迫收尾，让它先说苦衷，别硬凑结论。
const wrapUp = (q: string, late: boolean) =>
  late
    ? `（系统提醒：已到 ${Math.round(DEADLINE_MS / 1000)} 秒上限，不能再调用任何工具。` +
      `请先如实说明：查了哪些来源、拿到了什么、还缺什么，然后给出目前能确定的部分。` +
      `不确定就说不确定，不要为了凑答案编结论。不要输出任何函数调用、标签或标记。）`
    : `（系统提醒：工具调用次数已用完，不能再调用任何工具。请直接回答最初的问题「${q}」，` +
      `只用上文已经拿到的信息，信息不足就直说不足。不要输出任何函数调用、标签或标记。）`;

// —— 换向机制 ——
// 模型常见的毛病是"撞墙式搜索"：同一个意思换个说法反复搜，或者一个站点被拦了就反复试。
// 这里用一个通用信号来判断它是不是在原地打转，而不是为某道题写规则。

// 把一句话切成两字片段，用来粗略判断两次搜索是不是在讲同一件事
function grams(s: string): Set<string> {
  const t = s.toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]/g, "");
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / Math.min(a.size, b.size);
}

const pivot = (why: string) =>
  `（系统提醒：${why}。下一步必须换一条明显不同的路，不要再用刚才那组关键词。` +
  `三条路任选，能换几条换几条：` +
  `①口语换书面——媒体通常写成「XX理论」「XX事件」，把口头说法换成正式说法再搜；` +
  `②换站点——优先官方站、政府/高校站、维基，不要死磕已经被拦的那类站；` +
  `③换手段——直接用 run_python 请求接口或原始文件，而不是继续搜摘要。` +
  `三条都试过仍然拿不到，就如实说明还缺什么。）`;

export async function runLoop(
  session: Session,
  userText: string,
  onEvent: (e: Ev) => void,
  opts: Opts
): Promise<string> {
  const t0 = Date.now();
  session.record("user", { text: userText });
  session.push({ role: "user", content: userText });

  let failStreak = 0;
  let lastSearch: Set<string> | null = null;
  let pivots = 0;

  for (let step = 1; step <= opts.maxStep; step++) {
    const late = Date.now() - t0 > DEADLINE_MS;
    const isLast = step === opts.maxStep || late;

    onEvent({
      type: "thinking",
      label: late
        ? "时间到了，先整理答案…"
        : isLast
          ? "整理答案…"
          : `第 ${step} 轮 · 思考中`
    });

    const msgs = isLast
      ? [...session.messages, { role: "user" as const, content: wrapUp(userText, late) }]
      : session.messages;

    const msg = await chat(msgs, isLast ? undefined : opts.schemas);
    session.push(msg);

    if (!msg.tool_calls?.length) {
      let text = msg.content ?? "";

      // 提醒了还写标记，就再要一次纯文本
      if (isLast && /<[｜|]/.test(text)) {
        const again = await chat([
          ...session.messages,
          {
            role: "user" as const,
            content: "请只用自然语言重写上面的回答，不要输出任何函数调用或标记。"
          }
        ]);
        text = again.content ?? text;
      }

      session.record("assistant", { text });
      onEvent({ type: "answer", text });
      session.trim();
      return text;
    }

    let reason = "";

    for (const call of msg.tool_calls) {
      const args = call.function.arguments;
      onEvent({ type: "tool", name: call.function.name, args });
      session.record("tool_call", { name: call.function.name, args });

      const out = await runTool(call.function.name, JSON.parse(args || "{}"));

      failStreak = out.startsWith("❌") ? failStreak + 1 : 0;

      if (call.function.name === "web_search") {
        try {
          const q = String(JSON.parse(args || "{}").query ?? "");
          const g = grams(q);
          if (lastSearch && overlap(lastSearch, g) > 0.5) {
            reason = "连续两次搜索讲的是同一件事";
          }
          lastSearch = g;
        } catch {
          /* 参数不是合法 JSON 就不做重复判断 */
        }
      }

      onEvent({
        type: "result",
        name: call.function.name,
        chars: out.length,
        preview: out.slice(0, 50),
        text: out.slice(0, 2000)
      });
      session.record("tool_result", { name: call.function.name, chars: out.length });
      session.push({ role: "tool", tool_call_id: call.id, content: out });
    }

    if (!reason && failStreak >= 2) {
      reason = `连续失败 ${failStreak} 次`;
    }

    // 只插两次，防止提醒本身变成死循环
    if (reason && pivots < 2 && !isLast) {
      pivots++;
      session.record("pivot", { reason });
      session.push({ role: "user", content: pivot(reason) });
    }
  }

  session.trim();
  return "";
}

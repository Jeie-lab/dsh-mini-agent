import { chat } from "./llm";
import { runTool } from "./tools";
import type { Session } from "./session";

export type Ev =
  | { type: "thinking"; label: string }
  | { type: "tool"; name: string; args: string }
  | { type: "result"; name: string; chars: number; preview: string }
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

export async function runLoop(
  session: Session,
  userText: string,
  onEvent: (e: Ev) => void,
  opts: Opts
): Promise<string> {
  const t0 = Date.now();
  session.record("user", { text: userText });
  session.push({ role: "user", content: userText });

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

    for (const call of msg.tool_calls) {
      const args = call.function.arguments;
      onEvent({ type: "tool", name: call.function.name, args });
      session.record("tool_call", { name: call.function.name, args });

      const out = await runTool(call.function.name, JSON.parse(args || "{}"));

      onEvent({
        type: "result",
        name: call.function.name,
        chars: out.length,
        preview: out.slice(0, 50)
      });
      session.record("tool_result", { name: call.function.name, chars: out.length });
      session.push({ role: "tool", tool_call_id: call.id, content: out });
    }
  }

  session.trim();
  return "";
}

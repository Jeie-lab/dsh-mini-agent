import { chat } from "./llm";
import { runTool } from "./tools";
import type { Session } from "./session";

export type Ev =
  | { type: "thinking"; label: string }
  | { type: "tool"; name: string; args: string }
  | { type: "result"; name: string; chars: number; preview: string }
  | { type: "answer"; text: string };

type Opts = { schemas: any[]; maxStep: number };

export async function runLoop(
  session: Session,
  userText: string,
  onEvent: (e: Ev) => void,
  opts: Opts
): Promise<string> {
  session.record("user", { text: userText });
  session.push({ role: "user", content: userText });

  for (let step = 1; step <= opts.maxStep; step++) {
    const isLast = step === opts.maxStep;
    onEvent({
      type: "thinking",
      label: isLast ? "整理答案…" : `第 ${step} 轮 · 思考中`
    });

    const msg = await chat(session.messages, isLast ? undefined : opts.schemas);
    session.push(msg);

    if (!msg.tool_calls?.length) {
      const text = msg.content ?? "";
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

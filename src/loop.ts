import { chat } from "./llm";
import { toolSchemas, runTool } from "./tools";
import { trace } from "./trace";

export type Ev =
  | { type: "tool"; name: string; args: string }
  | { type: "result"; name: string; chars: number; preview: string }
  | { type: "answer"; text: string };

const MAX_STEP = Number(process.env.MAX_STEP ?? 6);
const KEEP = Number(process.env.KEEP_MSGS ?? 16);

function trim(messages: any[]) {
  if (messages.length <= KEEP) return;
  let cut = messages.length - KEEP;
  while (cut < messages.length && messages[cut].role === "tool") cut++;
  messages.splice(1, cut - 1);
}

export async function runTurn(
  messages: any[],
  userText: string,
  onEvent: (e: Ev) => void
): Promise<string> {
  trace("user", { text: userText });
  messages.push({ role: "user", content: userText });

  for (let step = 1; step <= MAX_STEP; step++) {
    const isLast = step === MAX_STEP;
    const msg = await chat(messages, isLast ? undefined : toolSchemas);
    messages.push(msg);

    if (!msg.tool_calls?.length) {
      const text = msg.content ?? "";
      trace("assistant", { text });
      onEvent({ type: "answer", text });
      trim(messages);
      return text;
    }

    for (const call of msg.tool_calls) {
      const args = call.function.arguments;
      onEvent({ type: "tool", name: call.function.name, args });
      trace("tool_call", { name: call.function.name, args });

      const out = await runTool(
        call.function.name,
        JSON.parse(args || "{}")
      );

      onEvent({
        type: "result",
        name: call.function.name,
        chars: out.length,
        preview: out.slice(0, 50)
      });
      trace("tool_result", { name: call.function.name, chars: out.length });
      messages.push({ role: "tool", tool_call_id: call.id, content: out });
    }
  }

  trim(messages);
  return "";
}

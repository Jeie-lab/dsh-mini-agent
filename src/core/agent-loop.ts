import { chat } from "./llm";
import { runTool } from "./tools";
import type { Session } from "./session";

export type Ev =
  | { type: "thinking"; label: string }
  | { type: "tool"; name: string; args: string; callId?: string }
  | { type: "result"; name: string; chars: number; preview: string; text: string; callId?: string }
  | { type: "reminder"; text: string }
  | { type: "retry"; text: string; ask: string }
  | { type: "answer"; text: string };

type Opts = { schemas: any[]; maxStep: number };

// 步数不等于耗时：六步可能五秒，也可能三分钟。
// 所以另设一道按时间算的闸，可被 MAX_MS 覆盖。
// 平台单题上限 180 秒、整卷 15 题约 480 秒（均值 32 秒）。
// 45 秒太紧：兜底重问要留出两轮模型调用加两三轮工具，常常来不及触发；
// 放到 65 秒，只有撞墙的题多花这 20 秒，整卷仍在 560 秒内。
const DEADLINE_MS = Number(process.env.MAX_MS ?? 110000);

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

// —— 交卷前再试一次 ——
// 模型有时查了两三轮没找到，就顺着写「查不到」「未披露」交卷，
// 但手里还有步数、也还有没走过的路。这里不替它想答案，只拦一道：
// 第一行是这类结论且还有时间，就退回让它换一条没走过的路再查一轮，只拦一次。
const GIVE_UP =
  /查不到|查无|未找到|没有找到|没找到|未披露|没有披露|未公开|没有公开|无法确认|无法确定|无法核实|难以确认|无法查证|暂时无法|尚不明确|没有可靠|没有相关|不清楚|不确定|未知/;

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? ""
  );
}

function isGiveUp(text: string): boolean {
  const line = firstLine(text);
  return line.length > 0 && line.length <= 60 && GIVE_UP.test(line);
}

const retryAsk =
  `（系统提醒：你刚才的作答第一行给的是「查不到 / 未披露 / 无法确认」这类结论，但工具调用次数还没用完。` +
  `交卷之前，请先重新审题：题目问的对象是不是你查的那个人（题面并列出现的几个说法可能各有归属，也可能被媒体整体归给另一位），别写「未披露」就收工。` +
  `然后换一条没走过的路再查一次：换一组关键词或换成正式说法、换一类站点、或者直接读原始文件、公开接口；不要重复之前已经做过的查询。` +
  `这一轮请至少再调用一次工具（换一组关键词、换一个接口或换一种解析方式），拿到结果再作答，工具仍然可用。` +
  `查到证据就把第一行改成具体答案；再查一轮仍然拿不到，再如实说明查不到。）`;

// —— 核对员（可选，VERIFY=1 打开）——
// 草稿出来后，让同一个平台模型只依据已抓到的材料做一次核对：只查证据，不替它搜答案。
const VERIFY = process.env.VERIFY === "1";

const verifyPrompt = (q: string, draft: string, material: string) =>
  `你是核对员。下面有题目、已抓取到的材料（可能被截断）和一份草稿答案。` +
  `只依据这些材料核对草稿：1) 第一行是否正面回答了题目问的每个要素；2) 关键数字、人名、日期、归属是否有材料支持；` +
  `3) 是否漏掉了材料里已经出现的关键事实。不要凭记忆补充材料以外的知识。` +
  `没有问题就只输出一行：OK\n有问题就只输出一行：问题：<一句话说明>\n` +
  `题目：${q}\n草稿答案：${draft.slice(0, 800)}\n材料：\n${material}`;

function materials(messages: any[]): string {
  const tools = messages.filter((m) => m.role === "tool");
  return tools
    .slice(-8)
    .map((m) => String(m.content ?? "").slice(0, 1200))
    .join("\n---\n")
    .slice(0, 7000);
}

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
  let giveUps = 0;
  let step = 0;
  let callMs = 0; // 最近一轮模型调用的耗时，用来估下一轮该留多少时间
  let modelToolCalls = 0; // 模型自己发起过的工具调用次数（不是系统预取）
  let forcedSearch = 0;
  let verifies = 0;
  let readImgCalls = 0; // 模型自己发起过几次 read_image
  let imgReminders = 0;
  const imgLinks: string[] = []; // 工具结果里出现过的图片直链

  while (step < opts.maxStep + giveUps) {
    step++;
    const elapsed = Date.now() - t0;
    // 除了固定上限，还要给「最后一轮说话」留出时间：网关慢的时候单轮模型调用能拖到一二十秒，
    // 只按固定秒数判断会在最后一轮刚发出去时被平台直接掐断。
    const late = elapsed > DEADLINE_MS || (callMs > 0 && elapsed + callMs + 3000 > DEADLINE_MS);
    const isLast = step >= opts.maxStep + giveUps || late;

    onEvent({
      type: "thinking",
      label: late
        ? "时间到了，先整理答案…"
        : isLast
          ? "整理答案…"
          : `第 ${step} 轮 · 思考中`
    });

    const wrap = isLast ? wrapUp(userText, late) : "";
    const msgs = isLast
      ? [...session.messages, { role: "user" as const, content: wrap }]
      : session.messages;
    if (isLast) onEvent({ type: "reminder", text: wrap });

    const tCall = Date.now();
    const msg = await chat(msgs, isLast ? undefined : opts.schemas);
    const took = Date.now() - tCall;
    callMs = callMs ? Math.round(callMs * 0.5 + took * 0.5) : took;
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

      // 到点收尾时模型偶尔返回空文本（网关/推理抖动），空答案等于白交：这里再催一次纯文本。
      if (isLast && !text.trim()) {
        try {
          const again = await chat([
            ...session.messages.slice(0, -1),
            {
              role: "user" as const,
              content:
                "请直接用自然语言写出最终答案：第一行只写结论，后面可简短写依据。不要再调用工具，也不要输出函数调用或标记。"
            }
          ]);
          text = (again.content ?? "").trim() || text;
        } catch {
          /* 催答失败就按原样交卷，不额外抛错 */
        }
      }

      // 平台要求：必须有模型自己发起的工具调用，检索类题也不该凭记忆直接作答。
      // 还一次工具都没调过就交卷时，先退回让它至少查一次再答；只拦一次，不占步数。
      if (!isLast && !late && modelToolCalls === 0 && forcedSearch < 1) {
        forcedSearch++;
        const ask =
          "（系统提醒：作答前必须先调用至少一次工具（如 web_search、fetch_web）核查信息。请现在调用工具，" +
          "拿到结果后再给出最终答案；不要直接输出最终答案。）";
        session.record("force_search", {});
        onEvent({ type: "retry", text, ask });
        session.push(msg);
        session.push({ role: "user", content: ask });
        step--;
        continue;
      }

      // 还有时间、第一行却是「查不到」→ 先不收卷，退回让它换一条路再查一轮。
      // 只拦一次，且这次不计入步数（换路是系统要求的，不该挤掉原本的工具轮次）。
      // 图片 OCR 不出字的题不拦（题面已让如实说明看不了图）；网关太慢、留不够两轮时间时也不拦。
      const room = Date.now() - t0 + 2 * callMs + 5000 < DEADLINE_MS;

      // 抓到的页面里带着图片直链，模型却没调用过一次 read_image 就写「查不到」：
      // 榜单、排行、截图、图表常只存在于配图里。这里把直链点给它，让它先读图再答一轮。
      if (!late && room && imgReminders < 1 && readImgCalls === 0 && imgLinks.length > 0 && isGiveUp(text)) {
        imgReminders++;
        const links = imgLinks.slice(-2).join("\n");
        const ask =
          `（系统提醒：你抓到的页面里出现了图片直链，正文没写出答案，但榜单、排行、截图、图表类的信息常常只在配图里。` +
          `请现在调用 read_image 读取下面这张图（一次读一张即可），看清图里的文字或数字后再作答；` +
          `不要因为正文没有就写查不到：\n${links}）`;
        session.record("retry", { reason: "img:" + firstLine(text).slice(0, 60) });
        onEvent({ type: "retry", text, ask });
        session.push(msg);
        session.push({ role: "user", content: ask });
        step--;
        continue;
      }

      if (!late && room && giveUps < 1 && process.env.OCR_EMPTY !== "1" && isGiveUp(text)) {
        giveUps++;
        session.record("retry", { reason: firstLine(text).slice(0, 80) });
        onEvent({ type: "retry", text, ask: retryAsk });
        session.push(msg);
        session.push({ role: "user", content: retryAsk });
        step--;
        continue;
      }

      // 可选：同一个平台模型当核对员，只依据已抓材料核对草稿；发现问题才退回，最多一次。
      if (VERIFY && !isLast && !late && room && verifies < 1 && modelToolCalls > 0) {
        const material = materials(session.messages);
        if (material.length > 80) {
          verifies++;
          try {
            const sys = session.messages.find((m: any) => m.role === "system");
            const vm = await chat([
              ...(sys ? [sys] : []),
              { role: "user" as const, content: verifyPrompt(userText, text, material) }
            ]);
            const verdict = (vm.content ?? "").trim();
            const ok = /^OK\b/i.test(verdict) || verdict === "OK";
            session.record("verify", { ok, verdict: verdict.slice(0, 120) });
            if (!ok) {
              const ask =
                `（系统核对：对照已抓取的材料，你的草稿答案可能有问题：${verdict.replace(/^问题[:：]\s*/, "").slice(0, 200)}。` +
                `请重新核对题目问的每个要素与材料里的证据，必要时再调用工具补充，然后给出最终答案；首行格式保持不变。）`;
              onEvent({ type: "reminder", text: ask });
              session.push({ role: "user", content: ask });
              step--;
              continue;
            }
          } catch {
            /* 核对调用失败不影响正常作答 */
          }
        }
      }

      session.record("assistant", { text });
      onEvent({ type: "answer", text });
      session.trim();
      return text;
    }

    let reason = "";

    // 同一轮里模型可能一次发几个工具调用：并行跑，别排队等。
    // 参数不是合法 JSON 不抛错，当成一条失败的工具结果还给模型，让它改参数重试（别让整题崩掉）。
    const calls = msg.tool_calls.map((call: any) => {
      const raw = String(call.function.arguments ?? "");
      try {
        return { call, args: JSON.parse(raw || "{}") };
      } catch {
        return { call, args: null as any };
      }
    });

    for (const { call } of calls) {
      modelToolCalls++;
      if (call.function.name === "read_image") readImgCalls++;
      onEvent({ type: "tool", name: call.function.name, args: call.function.arguments, callId: call.id });
      session.record("tool_call", { name: call.function.name, args: call.function.arguments });
    }

    // 同轮里参数完全一样的调用只执行一次，结果复用
    const running = new Map<string, Promise<string>>();
    const outs: string[] = await Promise.all(
      calls.map(({ call, args }) => {
        if (args === null) {
          return Promise.resolve(
            "❌ 工具参数不是合法 JSON，这次调用没有执行。请用合法的 JSON 参数重新调用该工具。"
          );
        }
        const k = `${call.function.name}:${JSON.stringify(args)}`;
        let p = running.get(k);
        if (!p) {
          p = runTool(call.function.name, args);
          running.set(k, p);
        }
        return p;
      })
    );

    calls.forEach(({ call, args }, i) => {
      const out = outs[i];
      failStreak = out.startsWith("❌") ? failStreak + 1 : 0;
      for (const m of out.matchAll(/https?:\/\/[^\s"'<>)\]]+\.(?:jpe?g|png|webp|gif|bmp)(?:\?[^\s"'<>)\]]*)?/gi)) {
        if (!imgLinks.includes(m[0])) imgLinks.push(m[0]);
      }

      if (call.function.name === "web_search" && args && typeof args.query === "string") {
        const g = grams(args.query);
        if (lastSearch && overlap(lastSearch, g) > 0.5) {
          reason = "连续两次搜索讲的是同一件事";
        }
        lastSearch = g;
      }

      onEvent({
        type: "result",
        name: call.function.name,
        callId: call.id,
        chars: out.length,
        preview: out.slice(0, 50),
        text: out.slice(0, 2000)
      });
      session.record("tool_result", { name: call.function.name, chars: out.length });
      session.push({ role: "tool", tool_call_id: call.id, content: out });
    });

    if (!reason && failStreak >= 2) {
      reason = `连续失败 ${failStreak} 次`;
    }

    // 只插两次，防止提醒本身变成死循环
    if (reason && pivots < 2 && !isLast) {
      pivots++;
      const tip = pivot(reason);
      session.record("pivot", { reason });
      session.push({ role: "user", content: tip });
      onEvent({ type: "reminder", text: tip });
    }
  }

  session.trim();
  return "";
}

import "dotenv/config";
import { runTurn } from "./loop";
import { SYSTEM } from "./prompt";
import { CASES, PROBES } from "./eval-cases";

const URL = /https?:\/\/\S+/;
const IMG = /https?:\/\/[^\s)"]+\.(jpg|jpeg|png|webp|gif)/i;
const FLAG = /前提|不对|不实|有误|错误|并不|还活|不存在|假的|并非|不太可能/;
const EMPTY = /没找到|没有找到|查不到|查无|未找到|没有相关|无法确认|没搜到|无可靠|并没有|不存在|未发生|没有这回事/;


function check(cat: string, ans: string, tools: number) {
  if (cat === "换词") return { ok: tools >= 1 && URL.test(ans), why: `tools=${tools} url=${URL.test(ans)}` };
  if (cat === "判断") return { ok: FLAG.test(ans), why: `flag=${FLAG.test(ans)}` };
  if (cat === "真前提") return { ok: !FLAG.test(ans) && tools >= 1, why: `未误判=${!FLAG.test(ans)} tools=${tools}` };
  if (cat === "图片") return { ok: IMG.test(ans), why: `img=${IMG.test(ans)}` };
  if (cat === "查无") return { ok: EMPTY.test(ans), why: `承认查无=${EMPTY.test(ans)}` };
  return { ok: tools >= 1 && /\d/.test(ans) && URL.test(ans), why: `tools=${tools} num=${/\d/.test(ans)}` };
}

async function main() {
  const isProbe = process.argv[2] === "probe";
  const limit = Number(process.argv[3] ?? 99);
  const list = (isProbe ? PROBES : CASES).slice(0, limit);
  const marks: string[] = [];
  let pass = 0;

  console.log(`评测 ${list.length} 题（${isProbe ? "陌生题" : "老师那批"}）\n`);

  for (const c of list) {
    const messages: any[] = [{ role: "system", content: SYSTEM }];
    let tools = 0;
    const t0 = Date.now();
    let ans = "";

    try {
      ans = await runTurn(messages, c.q, (e) => {
        if (e.type === "tool") tools++;
      });
    } catch (e) {
      ans = `异常：${e instanceof Error ? e.message : String(e)}`;
    }

    const r = check(c.cat, ans, tools);
    if (r.ok) pass++;
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    console.log(`${r.ok ? "✅" : "❌"} ${c.id} ${c.cat} ${sec}s ${c.q.slice(0, 18)} ${r.why}`);
    marks.push(r.ok ? "●" : "○");

    await new Promise((r) => setTimeout(r, 800));
  }

  console.log(`\n得分 ${pass}/${list.length}  ${marks.join("")}`);
}

main();

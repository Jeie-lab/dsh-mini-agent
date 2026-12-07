import "dotenv/config";
import { serper } from "./tools/backends/serper";
import { tavily } from "./tools/backends/tavily";

const q = process.argv.slice(2).join(" ") || "B站粉丝量top3的up主";

async function main() {
  console.log(`\n查询：${q}\n`);
  for (const b of [serper, tavily]) {
    console.log(`===== ${b.name} =====`);
    try {
      const hits = await b.search(q, 10);
      console.log(`共 ${hits.length} 条\n`);
      hits.forEach((h, i) => {
        let host = "";
        try {
          host = new URL(h.link).hostname.replace(/^www\./, "");
        } catch {
          host = "?";
        }
        console.log(`${String(i + 1).padStart(2)}. ${h.title}`);
        console.log(`    ${host}   ${h.link.slice(0, 90)}`);
        console.log(`    ${(h.snippet ?? "").slice(0, 90)}`);
        console.log("");
      });
    } catch (e) {
      console.log("失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }
}

main();

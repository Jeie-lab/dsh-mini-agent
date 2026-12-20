import type { Preset } from "./types";
import { BENCH_SYSTEM } from "../prompt";

// 跑分专用装配：工具只留跑分用得到的四个，少一个 schema 就少一份输入开销。
// 图片在入口就已经 OCR 成文字了，read_image 留着是为了题目里有多张图时还能补读。
export const benchPreset: Preset = {
  name: "bench",
  system: BENCH_SYSTEM,
  tools: ["web_search", "fetch_web", "fetch_list", "run_python", "read_image", "channel_top"]
};

import type { Preset } from "./types";

export const minimalPreset: Preset = {
  name: "minimal",
  system:
    "你是一个极简助手，本轮没有搜索工具，也没有图片工具。用户提问需要查资料时，不要猜测网址去抓取，直接说明：当前装配下我只有读取网页的能力，请把具体网址给我，或切换到 default 装配。回答简短，绝不编造答案。",
  tools: ["fetch_web"],
  maxStep: 2
};

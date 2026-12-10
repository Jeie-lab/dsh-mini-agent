# dsh-mini-agent

一个命令行的 AI 助手。给它一句话，它自己决定要不要搜索、要不要抓网页、要不要写段 Python 算一下，拿到材料之后再作答。整个过程的每一步都写进日志。

结构照着 DeepSeek Harness 的分层拆的：接模型、管工具、跑循环、记日志各管一摊。**加一个新工具只需要新增一个文件、在注册表里加一个名字，核心代码不用动。**

## 它现在会做什么

| 能力 | 实现 |
|---|---|
| 联网搜索 | Serper + Tavily 两个后端同时查，按链接去重、按词覆盖率和域名权重排序 |
| 读网页正文 | 剥掉标签取正文，按 focus 关键词抽最相关的几段 |
| 执行 Python | 调公开接口取实时数据、解析 PDF、批量核对，单次限时 10 秒 |
| 图片转文字 | 本地 tesseract OCR，题目里带图片附件时自动先读成文字 |
| 读图 / 调接口取数 | 遇到搜索查不到的实时数据，它会自己写代码去调接口 |

## 跑起来

```bash
npm install
# 在项目根目录建 .env，填两个 key：
#   DEEPSEEK_API_KEY=sk-...
#   SERPER_API_KEY=...
npx tsx src/index.ts
```

进入之后直接说话，`exit` 退出，`/preset minimal` 换成更精简的一套工具。

## 目录结构

```
src/
├── index.ts              交互入口：读输入、显示过程、打印答案
├── bench.ts              评测入口：一题进、一题出，按平台格式输出
├── prompt.ts             系统提示词
├── ui.ts                 终端渲染：配色、Markdown、表格对齐、等待动画
├── core/
│   ├── agent.ts          装配 preset 和 session
│   ├── agent-loop.ts     主循环：问模型 → 执行工具 → 结果塞回 → 再问
│   ├── llm.ts            只负责跟模型说话
│   ├── session.ts        对话历史 + append-only 日志
│   └── tools.ts          工具注册表：超时、熔断、缓存
├── tools/
│   ├── web-search.ts     搜索，底下调 backends/
│   ├── fetch-web.ts      抓网页
│   ├── run-python.ts     执行 Python
│   ├── read-image.ts     OCR 读图
│   ├── image-search.ts   搜图
│   └── backends/         serper.ts / tavily.ts / merge.ts / types.ts
├── presets/              不同的工具组合与人格
└── skills/report.ts      /report 技能：读素材分节写报告
```

## 管住死循环的三道闸

Agent 的"死循环"和程序里的 `while(true)` 不是一回事——它是**同一件事被反复做**：同一个页面反复读、同一个域名反复失败还接着试。所以护栏按"重复"设，不按"次数"设：

- 同一页一次对话只读一次
- 同一个域名连续失败两次，直接跳过，逼它换来源
- 单个工具 12 秒不返回就掐断
- 整体另有时间闸：默认 45 秒还没结论就收尾，改成先交代查到什么、还缺什么

## 三个可调的参数

| 参数 | 在哪 | 管什么 |
|---|---|---|
| `MAX_STEP` | `.env` | 一次提问最多循环几步，调大挖得更深也更容易跑偏 |
| `slice(0, 2000)` | `tools/fetch-web.ts` | 一页最多读多少字，调大吃 token，调小可能漏掉关键段 |
| `MAX_MS` | `core/agent-loop.ts` | 整体时间上限，默认 45 秒 |

## 接入评测平台

评测要求程序接收三个参数、往标准输出打一段固定格式的 JSON：

```bash
./dsh --baseurl <模型地址> --key <临时凭据> prompt "<题目>"
```

输出：

```
<hb_result>
{"answer":"...","outputs":[],"trace":"/绝对路径/bench_trace.jsonl"}
</hb_result>
```

`trace` 是执行轨迹，一行一条 JSON，字段 `seq / turn / time / role / content`，用来让评测平台复核"这个答案是查出来的还是编的"。

## 已知短板

- 需要长期积累类的问题（某个账号今天有多少条回答）依赖实时接口，接口反爬时只能降级说明
- 终端里的 Markdown 只做了粗体、标题、列表、表格，不支持嵌套
- 中文分词用的是两字切分的近似做法，不是真正的分词器，个别查询会有噪声

## 日志

每次对话都会往 `logs/agent-YYYY-MM-DD.log` 追加记录：用户输入、每次工具调用及其参数、工具返回字数、最终答案。跑完之后翻这个文件，能看到整条推理链。

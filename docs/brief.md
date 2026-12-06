# 项目素材

## 项目
dsh-mini-agent：一个最小可运行的 Agent 骨架，TypeScript 实现，约 700 行。模型接 DeepSeek（OpenAI 兼容协议），运行在阿里云 ECS（Ubuntu 22.04，Node v22.11.0）。

## 四个阶段的进展
1. 工具接入：把 web_search、fetch_web、image_search 做成工具，按 function calling 协议接进循环。请求带 tools 数组，模型返回 tool_calls，执行后以 role=tool 回填，带 tool_call_id。
2. 多后端融合：serper 与 tavily 两个搜索后端，统一契约为 name 与 search(query, n) 返回 Hit 数组。merge 层并发查询、按链接去重（去掉末尾斜杠）、加权打分（标题命中 +2、摘要命中 +1、双源印证 +3），取前三。
3. preset 装配：Preset 由四个字段构成，名字、系统提示词、装哪些工具、步数上限。default 装三个工具；minimal 只装 fetch_web，步数上限 2，提示词明确不许猜网址。切换 preset 等于换一套装配并新建会话。
4. TUI：循环只发事件，thinking、tool、result、answer，界面订阅渲染。转圈用 setInterval 加回车覆盖同一行；输入改用 rl.prompt()，避免打印与提示符抢同一行。

## 关键数据
- 评测集 23 题，固定题 14 道、陌生题 9 道。
- 固定题 11 道通过、3 道为判分规则误判、人工复核通过；陌生题 9 道全过。
- 一次典型搜索：serper 9 条加 tavily 10 条，去重后采用 3 条。
- 工具执行硬约束：超时 12 秒；同一域名连续失败 2 次熔断；结果缓存。
- 日志写在 logs/agent-YYYY-MM-DD.log，逐条记录 user、tool_call、tool_result、assistant，时间戳精确到毫秒。

## 遇到的问题与解法
1. fetch_web 没有 try/catch，一次网络失败导致整个对话崩溃，改为工具抛错、执行层统一捕获。
2. 步数走满仍无答案，最后一步不传 tools，强制总结。
3. 极简装配会猜网址，每次超时 12 秒，观感像卡死，提示词写硬「不许猜网址」，步数收到 2。
4. 界面与输入抢同一行，提示符重复出现，改用 rl.prompt()。
5. markdown 粗体正则遇多行失效，改为 [^*]+。
6. 融合打分「双源印证加 3」可能让两边都提到但并不相关的条目靠前，目前靠命中分抵消，仍属启发式。

## 尚未完成
- 融合排序改用更严格的相关性，如 BM25 或向量相似度。
- 会话裁剪目前按条数保留 16 条，可改为按 token 计。

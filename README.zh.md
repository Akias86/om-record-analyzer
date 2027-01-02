# OM Record Analyzer

一个用于分析 **Opus Magnum**(Zachtronics 解谜游戏)记录的 Web 工具。它从社区 API 拉取排行榜数据并绘制交互式帕累托前沿图,同时支持通过 WebAssembly 在浏览器本地验证 `.solution` 文件。

[English](./README.md)

## 功能

- **帕累托前沿可视化** — 为选定关卡绘制任意两个指标(成本、周期、面积、指令、高度、宽度、包围六边形、速率及其 `@∞` 变体)的交互式二维散点图。支持对数/线性坐标、拖拽缩放、overlap/trackless/looping 过滤、多 manifold 前沿计算。设置按组收纳在左侧可折叠面板中,图表空间不足时改为覆盖展开。
- **Records 排序** — 布尔标记按 O → T → L 优先于数值指标排序。T 和 L 默认关闭,点击依次切换为 true 优先、false 优先、关闭,并保存设置。
- **本地解答验证** — 点击 **Import .solution folder**（iOS 上为 **Import .solution files**）导入 Opus Magnum 存档。浏览器通过 WebAssembly 在本地完成验证与评分。
- **前沿检测** — 验证后的解答会叠加在帕累托图上，绿钻表示在前沿上，红钻表示不在前沿上。导入后，侧边栏会列出达到前沿的解答及其所属的 manifold。
- **批量验证页** — 点击 **Solution validator** 打开 `#/validator`，拖入整个 `.solution` 文件夹即可批量验证，表格会列出通过、失败和跳过的解答。
- **解答播放** — 首次播放时加载内嵌的 [Opus Magnum Web Player](https://om-player.pages.dev/)，切换记录时复用同一个播放器。支持播放、暂停、逐周期步进、调速和下载解答，也可通过 **Preview** 打开独立的 omclone 预览。缺少解答文件或 WebGL 2 不可用时，回退到已有的 GIF 或视频。
- **API 代理** — Cloudflare Worker 将请求代理到排行榜 API(`zlbb.faendir.com`),规避 CORS 并使 API 基址可配置。

### 成绩兼容性

新版排行榜的 `areaINF`、`heightINF`、`widthINF`、`boundingHexINF` 均使用 `{ level, value }`,增长率用撇号显示。Pareto 坐标轴对四个 `@∞` 字段统一沿用 `value × 100000^level` 数值转换,支持小数刻度及小于 1 的对数范围。`looping` 独立于 `rate`:进入稳态但不满足 Looping 的解仍可拥有 @∞ 成绩。

旧版已保存成绩会保留有限尺寸，但新版 Looping 状态和此前未测量的增长率显示为未知。重新导入相应 `.solution` 文件即可重算。旧版本的同内容文件不会被重复检测跳过。成绩版本 3 同时修复了进度回调清除验证器错误后，通关后碰撞被误记为 L 未知的问题。确认的通关后碰撞应为 `looping: false`。真正达到周期上限仍可能未知。导入去重时不会直接复用 L 未知的成绩。

内置验证器由 [Akias86/omsim fork](https://github.com/Akias86/omsim) 编译,使用包含增量模拟和碰撞控制的工作区(当前为 `extension` 分支)。这些接口已由 fork 提供,本项目无需额外补丁。

更新时,先启用 Emscripten 环境,在本地 fork 目录运行 `make libverify.wasm`。构建直接使用当前工作区,包括未提交修改,无需先提交或推送。编译选项和导出接口由 fork 的 Makefile 管理,默认启用 PGO(`PGO=0` 可关闭)。仅在构建成功后,手动将 `build/libverify.wasm` 复制到本项目的 `src/lib/verify/libverify.wasm`,再运行 `pnpm test`。

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 前端 | React 19 + TypeScript 6,Vite 8,Recharts 3 |
| 后端 / 托管 | Cloudflare Workers(Wrangler 4),SPA 静态资源 |
| 验证引擎 | WebAssembly(Emscripten 编译的 `libverify.wasm`) |
| 并行 | Web Worker 池(共享编译后的 WASM 模块,transferable 缓冲区) |
| 代码检查 | Oxlint(Oxc) |
| 包管理 | pnpm |

## 架构

```
浏览器 SPA ── /api/om/* ──▶ Cloudflare Worker ──▶ zlbb.faendir.com(排行榜 API)
   │
   ├─ /puzzles/*.puzzle  (静态资源,用于验证)
   └─ libverify.wasm     (加载到 Web Worker 中,模拟并评分解答)
```

- **路由** — 轻量哈希路由:`#/puzzle/:id` 打开关卡;`#/validator` 打开批量验证器。从记录表或图表播放时,URL 自动变为 `#/puzzle/:id?record=:recordId`,复制或刷新此链接会自动打开播放器并从头播放,不受当前视图和筛选影响。关闭播放器会清除播放参数,浏览器前进/后退也会同步播放状态。缺少记录 ID 的旧记录使用 `solution` 或 `gif` 参数定位。
- **验证流水线** — `verifyBatch` 编排:并行预取全部唯一关卡字节(内存缓存)→ 将解答字节派发到 Web Worker 池(2–4 个 worker,共享同一份编译后的 WASM 模块)→ 通过进度回调收集结果。解答缓冲区以 transferable 形式发送(零拷贝)。worker 不可用时自动回退主线程。
- **前沿计算** — `computeUserFrontierByManifold` 将排行榜分数与用户分数合并,按 manifold 计算非支配集,并标记「登上前沿 **且不等于任何排行榜记录**」的用户解答(即真正推进前沿的新点,而非平局)。
- **缓存** — 社区榜侧栏和关卡详情共用一份关卡目录，在 `localStorage` 中缓存一天。打开关卡时获取最新记录，批量检查可使用 Worker 缓存。刷新页面后，本地解法和前沿摘要仍会保留。

## 前置要求

- Node.js(ES2023+ 运行时)
- pnpm

## 快速开始

```bash
pnpm install
pnpm dev
```

打开 Vite 打印的本地开发地址。开发服务器通过 `@cloudflare/vite-plugin` 同时本地运行 Cloudflare Worker,因此 `/api/om/*` 代理开箱即用。

## OLLB 独立榜单

在社区榜（**Community leaderboard**）侧栏点击 **LLM leaderboard**，或直接访问 `/llm/` 打开 OLLB。OLLB 首次沿用社区榜的主题偏好，之后单独保存设置。

- 在侧栏选择解法文件夹或拖入多个 `.solution` 文件，浏览器会使用社区榜的 `libverify.wasm` 批量验证。解法分榜保存在本机，可在单关的 **Records** 和 **Pareto chart** 中比较和回放。清除 OLLB 的本地解法不会影响社区榜。
- 本地验证在首次通关（`@V`）时停止。对没有保存成绩的解法，验证器会在前 1,000 个周期内检查是否陷入无产出的循环。无法提前判定时仍最多模拟 150,000 个周期。重复导入达到周期上限的文件会跳过模拟，修改文件内容、清空本地解法或刷新页面后会重新验证。
- 导入时跳过初始重叠的解法，按 G、C、A、I、T 五项成绩对比同关本地解法和 OLLB 当前前沿。绿色标记仅供投稿前参考。导入不会投稿，正式结果以 OLLB 服务器复验为准。
- 在侧栏点击 **Submit frontier…**，按 OLLB 最新前沿筛选解法。核对勾选项并填写统一署名，每个解法可单独填写评论。只有点击最后的 **Submit** 才会发送勾选的原件和对应评论。入榜后，解法原件及其内嵌名称、评论都会公开。任何人都能查看周榜上的署名，请使用可公开的名字。
- 分析器自动分批，每批最多 200 份、4 MiB。结果按解法列出，入榜和同分记录可直接打开回放。遇到收件状态不明的批次时，后续批次会停止发送。重试前请先检查 **Recent uploads**。
- 在侧栏切换 **Overview**、**Recent uploads** 和 **Weekly challenge**。窄屏下点击菜单图标（**Open navigation**）展开侧栏。也可按合集、章节浏览，或通过关卡名、编号搜索。
- **Overview**（`/llm/#/`）通过一次 `GET /champions` 请求加载全榜概览。普通关、聚合物关显示 GC、GA、CG、CA、AG、AC、Sum 七列，成绩顺序为 G/C/A。生产关显示 GC、CG、IG、IC、Sum 五列，成绩顺序为 G/C/I。
- **Recent uploads**（`/llm/#/recent`）按入榜时间倒序列出全站所有曾入榜的解法及评论，包括已落榜的解法。每次加载 50 条，滚动到底部自动加载下一页。同批记录按 ID 倒序排列，时间按浏览器本地时区以 `yyyy/mm/dd hh:mm:ss`（24 小时制）显示。点击刷新可回到最新记录。
- **Weekly challenge**（`/llm/#/weekly`）可查看本周排名或上周最终排名，起止时间按本地时区显示。各指标从左到右依次比较，数值越小越好。开头的 `T` 表示仅限无轨解法。点击 **Draw details** 可查看 drand 轮次和随机数。**Show authors** 默认关闭，开启后可查看未经身份验证的署名。
- 照常投稿即可参赛。当周挑战关卡中，每份符合条件且在当周获得 `SUCCESS` 的解法单独排名，退出前沿后仍保留周榜资格。每周从北京时间周一 00:00 开始，参赛资格以入榜时间为准，请预留验证时间。
- 点击关卡名进入单关页，例如 `/llm/#/puzzle/P007`。**Records** 和 **Pareto chart** 共用该关的当前前沿，包括没有获得类别冠军的解法。Records 沿用社区榜的拖动列头排序和 T 列优先级，只显示首次通关成绩。图中边界仅反映所选的两个坐标轴。
- 点击成绩即可回放，复制地址栏中的链接即可分享，例如 `/llm/#/puzzle/P007?record=123`。关闭回放后返回原列表。解法落榜后，页面会通过历史接口核对关卡与记录 ID，仍可播放原件。

分析器将榜单查询和 `POST /api/ollb/submissions` 投稿请求转发到 `OLLB_API`。上线时先发布支持关卡分组、`/records/history`（可选参数 `puzzle_id`）、`/champions` 和 `/challenges/weekly` 的 [OLLB 服务](https://github.com/Akias86/om-llm-leaderboard)。周榜代理 `GET /api/ollb/challenges/weekly` 仅接受 `week=current|previous` 和 `showAuthor=true|false` 两个可选参数，每个参数最多出现一次。

在分析器中运行 `npm run dev`，打开 Vite 输出地址下的 `/llm/`，**开发模式默认连接线上榜单，确认投稿也会正式发布。**配置了 `HTTPS_PROXY` 或 `HTTP_PROXY` 时，Vite 通过 Node 转发到 HTTPS 上游，以便使用代理。要联调本地后端，在 OLLB 仓库运行 `npm run dev`，再在分析器的 `.dev.vars` 中设置 `OLLB_API=http://127.0.0.1:8787` 并重启 Vite。

## 播放器配置

独立播放器 `om-web-player` 默认从 `https://om-player.pages.dev` 的根路径（`/`）加载。可在 `wrangler.jsonc` 中设置 **Worker 运行时变量** `PLAYER_ORIGIN`。

```jsonc
"vars": {
  "LEADERBOARD_API": "https://zlbb.faendir.com",
  "OLLB_API": "https://ollb.akias.workers.dev",
  "PLAYER_ORIGIN": "https://om-player.pages.dev"
}
```

实时播放对排行榜记录和本地解法统一开启碰撞检测。播放器根据后台分析自动选择持续播放(有原生认证的安全循环缓存时使用缓存)或 `0..@V` 通关重播。确认通关后停止/碰撞,或已通关且没有持续物料活动的解法,会在通关终点停留一个播放周期再重播(默认 5 周期/秒时为 0.2 秒);暂停或零速冻结停留,正反单步可推进或退回。分析失败或预算不足时不猜测重播策略;实时播放发现通关后碰撞时仍可切为通关重播。通关前碰撞仍停止,未通关不会提前重播。宿主不再发送 `collisionDetection`、`replayAtVictory`,也不依赖其已移除的只读状态。此自动策略需使用匹配的当前播放器版本;旧版线上播放器仍可连接,但保留自身播放行为。独立解法验证器不变。

播放区域保持原版 GIF 的 826:647 比例（最大 826×647 CSS 像素）,弹窗按可用视口收紧,不在画面周围额外留白。播放器直接绘制固定 826×647 画布,浏览器自然处理缩放,不补偿 DPR。

本地开发时，将 `.dev.vars.example` 复制为 `.dev.vars`。如果本地播放器运行在 4174 端口，设置 `PLAYER_ORIGIN=http://127.0.0.1:4174` 后重启 `pnpm dev`。线上更新 Worker 变量后刷新页面即可，**无需重新构建前端**。远程解答文件需允许跨域访问（CORS）。

首次播放时，宿主通过 `/api/config` 获取播放器域名。该接口只返回公开域名，响应不缓存。页面内复用播放器，关闭弹窗会暂停播放。播放器为带版本号的运行时资源设置 30 天的 HTTP 缓存。

### 本地解法播放

点击用户解法的表格行、图表点或图表侧边列表中的解法名即可播放。重合点选择列表同时包含排行榜记录与本地解法。共用原播放器控件、Download(保留原文件名)及 Preview 按钮,不查询本地解法的 GitHub 作者。模拟器不可用时,本地解法没有 GIF/视频兜底,弹窗会显示错误,仍可下载或打开 Preview。

验证成功后，成绩和原始文件会一起保存在**当前浏览器的 IndexedDB** 中。旧成绩会在首次使用时自动迁移，已有的本地播放链接仍可使用。只有成绩的旧记录可通过重新导入补齐解法文件。保存失败时，当前标签页仍可使用该解法，并会显示提示。Clear 会同时清除成绩和文件。

本地播放地址为 `#/puzzle/:id?user=:localRecordId`，同一浏览器刷新后可恢复。URL 不包含文件内容或存储键，**不能跨浏览器或设备分享解法**。缺少对应本地数据时会提示重新导入。本地播放时文件不会上传到排行榜或 Worker。播放时文件传给配置的模拟器 iframe，点击 Preview 时传给打开的预览窗口。

## 脚本

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动 Vite 开发服务器(含 HMR + 本地 Worker) |
| `pnpm build` | 类型检查(`tsc -b`)后生产构建 |
| `pnpm preview` | 构建后本地预览生产产物 |
| `pnpm deploy` | 构建后部署到 Cloudflare Workers(`wrangler deploy`) |
| `pnpm lint` | 运行 Oxlint |
| `pnpm test` | 使用 Node.js 内置测试运行器检查播放器、配置、成绩、图表及 WASM 回归测试 |
| `pnpm cf-typegen` | 重新生成 Cloudflare Worker 类型定义 |

## 部署

部署目标是 Cloudflare Workers。`LEADERBOARD_API` 环境变量(默认 `https://zlbb.faendir.com`)配置上游排行榜 API,可在 `wrangler.jsonc` 中设置或通过 Wrangler secret 配置。

```bash
pnpm deploy
```

## 项目结构

```
om-record-analyzer/
├── worker/index.ts          Cloudflare Worker:/api/om/* → 排行榜 API 代理
├── public/puzzles/          264 个 .puzzle 文件(静态资源,用于验证)
├── src/
│   ├── App.tsx              哈希路由
│   ├── api/om.ts            API 客户端 + localStorage 缓存层
│   ├── components/
│   │   ├── Sidebar.tsx      关卡树、导入 UI、前沿结果列表
│   │   └── ParetoChart.tsx  主图:散点、帕累托覆盖、缩放、用户点
│   ├── state/userSolutions.tsx   Context:本地导入 + 前沿摘要
│   ├── lib/
│   │   ├── manifold.ts      Manifold 定义 + 帕累托前沿算法
│   │   ├── userFrontier.ts  共享前沿计算 + 批量摘要
│   │   └── verify/
│   │       ├── verifier.ts    WASM 加载器(编译一次,每个 worker 实例化)
│   │       ├── verifyWorker.ts  Worker 入口:在 worker 中执行验证
│   │       ├── workerPool.ts  Worker 池(含主线程回退)
│   │       ├── batch.ts      批量编排(预取 + 并行派发)
│   │       ├── run.ts        纯验证核心(worker 与主线程共用)
│   │       ├── puzzle.ts     缓存关卡字节 + 并行预取
│   │       ├── metrics.ts    从 WASM 计算评分指标
│   │       ├── solution-parse.ts  解析 .solution 头(关卡 ID、名称)
│   │       ├── format.ts     VerifiedScore → 可读字符串
│   │       ├── compare.ts    对比验证分数与排行榜记录
│   │       └── libverify.wasm  预编译 Emscripten 验证器二进制
│   └── test/TestPage.tsx    批量验证页(#/validator)
├── wrangler.jsonc           Cloudflare Worker 配置
└── vite.config.ts
```

## 说明

- 解答验证完全在客户端进行。WASM 二进制(约 180 KB)在主线程编译一次,编译后的 `WebAssembly.Module` 共享给每个 worker,worker 只需执行廉价的实例化/链接步骤。
- 导入后的前沿列表使用 Worker 的排行榜缓存。打开关卡时会获取最新排行榜数据，并更新侧栏中的该关卡前沿。
- `tests/` 使用 Node.js 内置测试运行器检查播放器客户端与协议、Worker 运行时配置、成绩、图表控件与坐标轴及内置 WASM 验证器;`src/test/` 存放的是运行时批量验证页面,而非自动化测试。

## 感谢

- [**omsim**](https://github.com/ianh/omsim) — 原始 C 模拟与评分引擎。
- [**zachtronics-leaderboard-bot**](https://github.com/zachtronics-leaderboards/zachtronics-leaderboard-bot) — 帕累托前沿的计算规则(manifold 定义、指标偏序关系、支配判定)通过分析该项目得出。


# 交接文档 · 手机版币安风行情 App

> 交接对象：Codex（接手的优化者）
> 交接人：大肥鱼（前序实现者）
> 日期：2026-12-05
> 仓库：`E:\Binance`，分支 `mobile-app`（基线 master `6092d2d` 为旧桌面看板）

---

## 1. 项目一句话

纯前端静态 SPA 的币安风行情 App：行情 / K 线（含指标）/ 数据 / 设置四页，手机优先，数据全程走币安公开行情专线（无需代理），无交易功能。

**状态：网页版已交付并通过 Bismarck（用户）手机验收（2026-12-05 18:03 交接点），进入细节优化阶段。APK 打包（Capacitor）未开始，是下一阶段。**

## 2. 立即上手

```powershell
# 运行（两种方式都行）
# A. 手机/浏览器验收：局域网托管
python -m http.server 8018 --directory E:\Binance
# 手机开 http://<本机局域网IP>:8018/index.html（电脑与手机同一热点/WiFi，手机关代理）

# B. 电脑快速看：双击 index.html（file:// 直开可用，这是硬约束）

# 测试（必须裸命令，Node 26 下 `node --test tests/` 会 MODULE_NOT_FOUND）
node --test
# 期望：25/25 pass（tests/indicators.test.mjs 17 例 + tests/store.test.mjs 8 例）
```

- 无构建步骤、无 npm 依赖、无 package.json、无框架。改完刷新即生效。
- git 提交历史即开发日志：`git log --oneline`（17 个提交，每个提交对应一个任务/修复）。

## 3. 硬约束（违反任一即破坏现状，改动前必读）

1. **禁止 ES modules**：不能用 `import`/`export`/`<script type="module">`。file:// 下模块加载被 CORS 拦死。所有 js 都是 IIFE + `globalThis.XXX`，用多个 `<script>` 按顺序加载。
2. **file:// 双击必须可用**：index.html 不依赖任何服务器特性（manifest 在 file:// 下失效属预期，不影响功能）。
3. **数据源**：只用 binance.vision 行情专线——
   - REST `https://data-api.binance.vision/api/v3`
   - WS `wss://data-stream.binance.vision/stream?streams=...`
   - **不要切回 api.binance.com / stream.binance.com**（直连被墙，这是整个项目的前提）
4. **fapi.binance.com 实测 HTTP 451（地区限制）**：数据页为此内置降级（现货 taker 口径，`FAPI_OK=false` 常量在 `js/views/data.js:37`）。不要删降级分支。
5. **日线锚定 UTC**：币安 App 的日线与 API klines 一致（App 轴标 08:00=北京时间即 UTC 零点）。币安**网页版**图例是 UTC+8 锚定，数值不同，不要把网页版数值当基准对账。
6. **红涨绿跌**：`--up:#F6465D` / `--down:#0ECB81`（`style.css :root`），`colorScheme` 可切绿涨红跌。canvas 里的颜色常量在 `js/views/kline.js` 顶部（JS 常量，不读 CSS 变量），切色靠 `schemechange` 事件触发 `rebuildChart`。
7. **测试命令**：`node --test`（裸）。新增测试放 `tests/`，JS 侧双模式导出模式照 `js/indicators.js` / `js/store.js` 尾部。
8. **Windows 环境**：PowerShell 内联 `$` 会被吞，脚本写成文件再 `node xxx.mjs` 跑；不要用 `&&` 串命令。
9. **测量网络必须用 node fetch**：本机系统代理会被打开（用户会开梯子），`Invoke-WebRequest` 走系统代理，会把"走代理通"误判成"直连通"。

## 4. 架构与文件地图

```
E:\Binance\
├── index.html                 唯一入口，script 加载顺序：api → format → indicators → router → store → symsheet → views/markets → views/kline → views/data → views/settings → app
├── manifest.webmanifest       PWA（standalone，theme #0b0e11）
├── icons\icon-192.png / 512   node 脚本生成的 K 线 icon（icons/gen-icons.js 可重跑，无依赖）
├── style.css                  全局变量（--up/--down 等）、body 骨架
├── lightweight-charts.standalone.production.js   v5.0.9 本地版（不要换 CDN）
├── js\
│   ├── api.js        REST/WS 封装：fetchKlines/fetch24hr/fetchTickers24h/fetchPrices/openWS/closeWS（指数退避重连 1s→30s）
│   ├── format.js     fmtPrice（分段精度）/fmtCompact/fmtPct
│   ├── indicators.js 13 指标 + calcPeriodChange，双模式导出（浏览器 globalThis.IND + node module.exports）
│   ├── router.js     hash 路由：register/go/start，四路由，未知→markets（replaceState 不压历史），destroy→render
│   ├── store.js      localStorage 封装：get/set/reset，异常静默降级内存，keys: watchlist/indicatorCfg/colorScheme/lastSymbol/dataSymbol
│   ├── symsheet.js   共享币种切换弹层：SymSheet.open({currentSymbol,onPick})/close()，哨兵历史条目，宿主 destroy 必须 close()
│   ├── app.js        bootstrap：ColorScheme.apply() → 注册四视图 → ROUTE.start()
│   ├── views\markets.js   行情页（自选/现货、搜索、排序、WS 逐行 patch、exchangeInfo 24h 白名单过滤、底部导航）
│   ├── views\kline.js     K 线页（周期条×11、蜡烛+量+多副图、指标弹层、统计条、币种弹层、CNY 折算、INIT_BARS 视区）
│   ├── views\data.js      数据页（现货 taker 降级图、档位、自选横条、币种弹层）
│   ├── views\settings.js  设置页（涨跌色、自选管理、数据源说明、清缓存）
│   └── app-legacy.js      旧桌面版 UI（已不加载，仅作参考，不要引用）
├── css\  markets.css / kline.css / data.css / settings.css（各页 .mk- / .kl- / .dt- / .st- 前缀）
├── tests\  indicators.test.mjs（17）/ store.test.mjs（8）
├── docs\specs\2026-12-05-mobile-binance-app-design.md   设计 spec（权威文档）
├── docs\plans\2026-12-05-mobile-binance-app.md          施工计划（11 任务）
└── .superpowers\sdd\2026-12-05-mobile-binance-app\      开发台账：progress.md（含全部裁定/deferred minors）、各任务 brief/report/review 包
```

**开发模式约定**：每个视图 IIFE 内一个实例状态 `s`，所有异步回调先验 `state !== s || !s.alive || s.symbol !== sym`；`render()` 开头防御性 destroy；`destroy()` 清定时器 + `API.closeWS()` + `chart.remove()` + 解绑监听 + `SymSheet.close()`。

## 5. 数据链路速查

| 用途 | 接口 |
|---|---|
| K 线 | `GET /api/v3/klines?symbol=&interval=&limit=500`（秒级 time，UTC 锚定） |
| 全市场 24h | `GET /api/v3/ticker/24hr`（逐 symbol） |
| 搜索/币种列表 | `GET /api/v3/ticker/price`（全量 USDT 过滤） |
| 交易状态白名单 | `GET /api/v3/exchangeInfo`（~340KB，localStorage 缓存 24h，滤下架杠杆币） |
| 实时 | WS `!miniTicker@arr`（行情页）/ `<sym>@kline_<itv>`（K 线页） |
| CNY 折算 | `https://open.er-api.com/v6/latest/USD`，localStorage `cnyRate` 缓存 1h |
| 数据页 | fapi 451 降级为现货 klines index 9（takerBuyBaseVolume）/index 5（volume） |

## 6. 已知问题与延后清单（按优先级）

从开发台账汇总，**全部已在验收中判定可带病发布**，Codex 可按价值挑着修：

**值得优先处理：**
1. 新代码零单测：`symsheet.js`、`dataSymbol`/`lastSymbol` 逻辑、`INIT_BARS` 视区都无测试（25/25 只覆盖 indicators/store）。
2. `lastSymbol` 死键：kline.js 仍写、无消费者（数据入口已改用 `dataSymbol`），注释陈旧——清理或明确用途。
3. 三份重复 `isUSDT()`（markets/symsheet/data）+ 三份 `goBack()`（kline/data/settings）+ 三份 `el()`——建议收敛到 `js/util.js`。
4. `.ss-root` 弹层是滚动容器内 absolute：轻微滚动后弹层底边出屏（kline/data 同族结构问题）。
5. 数据页 60s 轮询无失败退避；页内 fetch 无超时（kline/data 两处）。

**体验打磨（用户可能在意）：**
6. 自选排序是上移/下移按钮，spec 原文是拖拽排序（已裁定接受按钮版，升级可选）。
7. 回前台（visibilitychange）不刷新 24h 统计，最多滞后 30s。
8. `FAPI_OK` 可升级成启动 ping + 缓存自动切换（网络环境变化自动恢复合约口径）。
9. 月线（1M）档：用户明确说**不加**。
10. MACD 柱是两态色（红/绿），币安是四态；Task 6 按任务要求实现，升级可选。
11. 0% 涨跌幅：markets 列表已 dim，kline 页头部已 dim；其余位置自查。
12. iOS 安全区/底栏观感真机复验（仅安卓验过？实际上验收在安卓浏览器完成，iOS 未验）。

**收纳在台账的 40+ 条 Minor**：`E:\Binance\.superpowers\sdd\2026-12-05-mobile-binance-app\progress.md`，每条带文件行号线索。

## 7. 下一阶段（APK 打包，另行立项）

Bismarck 的路线是「手机网页 → 验收 → 打包 APK」。网页版已验收，APK 阶段建议：
- **Capacitor** 包 WebView（改动最小，资产目录指 E:\Binance 的静态文件）+ Android Studio 签名
- 打包前应处理：manifest 补 `purpose:"maskable"` 图标档；确认 file:// 与 asset:// 混合加载下 localStorage 键不冲突
- 验收基准不变：四页功能 + 无需代理 + 首屏 ≤2s

## 8. 复现与验证方法（给 Codex 的实操提示）

```powershell
# 起服务（手机验收或浏览器测试）
python -m http.server 8018 --directory E:\Binance

# 冒烟路径（浏览器控制台或 DevTools）
# 1) 首页列表动 → 点币进 K 线 → 切周期 → 指标弹层勾 MACD/RSI/KDJ
# 2) 顶栏币对名 → 币种弹层 → 选币
# 3) 底栏 数据 → 自选 chips → 顶栏切币
# 4) 底栏 设置 → 切绿涨红跌 → K 线页配色跟随 → 切回
# 5) 清缓存 → 二次确认 → 恢复默认
```

**重要坑：改完 JS 后，仍在跑的旧标签页会执行旧代码**——路由新页会 404 回首页、数据看起来"没生效"。验收/截图前必须强刷（Ctrl+F5 或 `ignoreCache` 重载）。手机端下拉刷新或关标签重开。

**另一坑**：本机曾出现 `data-api.binance.vision` 偶发 `ERR_CONNECTION_CLOSED`（浏览器），node 直连同时间正常——疑似代理路径抖动。遇到时先用 node fetch 验直连（见 §3.9），别急着改代码。

## 9. 台账与文档

- `docs/specs/…-design.md`：设计 spec，**冲突时以 spec 为权威**
- `docs/plans/…-app.md`：11 任务施工计划
- `.superpowers/sdd/…/progress.md`：全部裁定（Ruling）、deferred minors、每任务审查记录——**改动前必读它，避免重做已裁定事项**
- `.superpowers/sdd/…/task-N-report.md`：各任务实现报告（含 TDD 证据、实盘对账数据）

## 10. 关键数值参考（验收时实测，2026-12-05 行情）

- fapi：HTTP 451（地区限制），连接层可达
- 币安 App 对账通过：MA(7) 54,457.49 / MA(25) 60,850.03 / MA(99) 75,598.52 / RSI(6) 4.66（13:47 截图与实现一致，差值=活棒漂移）
- INIT_BARS：1m 180 / 5m 144 / 15m 192 / 30m 288 / 1h 96 / 4h 120 / 6h 80 / 12h 60 / 1d 130 / 1w 119（用户给的币安视区标准换算）

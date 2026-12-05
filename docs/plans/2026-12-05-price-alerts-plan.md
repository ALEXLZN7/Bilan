# 价格提醒系统 · 实施计划（B 方案）

> 交接对象：ChatGPT
> 前序文档：`E:\Binance\HANDOFF.md`（项目约束、架构、数据链路——**动手前必读**）
> 日期：2026-12-05
> 需求人：Bismarck

---

## 0. 当前基线警告（先做这件事）

本计划写作时，工作区有**未提交的美化改动**（ChatGPT 前一轮工作）：`css/*.css`、`index.html`、`js/app.js`、`js/router.js`、`js/views/data.js`、`js/views/markets.js`、`style.css` 共 9 个文件被修改，另有未跟踪的 `HANDOFF-OpenCode.md`。

**动手实现本计划前，先把美化改动提交**（建议 `git add -A && git commit -m "style: UI beautification"`），让本计划基于干净基线施工。若美化有半成品，先收尾。

## 1. 目标

给 App 增加价格提醒：满足条件时发**系统横幅通知**。目标环境是 APK（Capacitor 打包后），开发期在网页里用轮询逻辑先行验证。

用户已选定 **B 方案：WorkManager 周期轮询（最短 15 分钟）**，不做前台服务、不做服务端推送。

## 2. 技术核心：穿越检测（弥补 15 分钟粒度）

每次检查不只比对"当前价 vs 目标价"，而是取上次检查时刻 → 本次检查时刻之间的 K 线（1m 或 5m，`API.fetchKlines`，startTime=上次检查时间），用这批 K 线的 **high/low 区间**判断是否扫过目标价：

```
触发条件（跌破 X）= min(lows in window) <= X 且 上次检查时价格 > X
触发条件（涨破 X）= max(highs in window) >= X 且 上次检查时价格 < X
```

这样即使 15 分钟内价格冲过去又回来，也不会漏报。窗口内数据用 `fetchKlines(sym, '1m', N, startTime)`（N = 距上次检查的分钟数 + 2）。

**注意**：`js/api.js` 现有 `fetchKlines` 不支持 startTime 参数——需要扩展（加可选第 4 参，拼 `&startTime=`），保持向后兼容。

## 3. 第一批功能范围（本计划实施）

1. **到价提醒**：跌破 / 涨破目标价
2. **接近提醒**：距目标价 ±0.5%（可调常量）时先发一条"接近中"，到价再发正式触发——两级各算一条，冷却独立
3. **冷却时间**：同一提醒触发后默认 4 小时内不重复（提醒级可调，存于提醒对象）
4. **免打扰时段**：默认 23:00–08:00 静默（触发只入历史不发通知）；用户可关
5. **触发历史**：入 STORE，设置页可看（时间/币种/类型/当时价格），保留最近 100 条
6. **点通知直达**：通知点击 → App 打开落在该币 K 线页（`#/kline/<SYM>`）
7. **一键暂停全部**：设置页总开关 `alertsPaused`，暂停期间照常检查但只入历史
8. **批量检查**：一次 WorkManager 周期检查所有 enabled 的提醒（一次拉多币种价格，用 `!miniTicker` REST 等价物 `/ticker/24hr?symbols=["A","B"]` 或逐币 klines，注意 symbols 参数是 URL 编码的 JSON 数组）

**明确不做（第二批候选，用户未选）**：24h 涨跌幅提醒、新高新低、均线交叉、RSI 极值、桌面小组件、月线。

## 4. 数据模型（STORE 新键）

```js
// STORE.get('alerts')  默认 []
// 元素结构：
{
  id: 'al_1699999999',        // 唯一 id（时间戳）
  symbol: 'BTCUSDT',
  condition: 'below',         // 'above' | 'below'
  target: 42000,              // 目标价
  proximity: 0.005,           // 接近阈值比例，默认 0.5%
  enabled: true,
  cooldownHours: 4,
  createdAt: 1796460000000,
  lastFiredAt: null,          // 上次正式触发时间戳（冷却判断）
  lastProxiedAt: null,        // 上次接近提醒时间戳
  lastCheckAt: null,          // 上次被检查的时间戳（穿越检测窗口起点，全局游标更好，见下）
}
// 每提醒各自记 lastCheckAt（新建时=当前时间，防止新提醒立刻用全历史误触发）

// STORE.get('alertHistory')  默认 []，unshift 新记录，超 100 条裁断
// { id, alertId, symbol, kind:'fire'|'proxy', price, at }

// STORE.get('alertsMeta')  { paused:false, dndStart:'23:00', dndEnd:'08:00', dndEnabled:true }
```

## 5. 模块与文件

| 文件 | 职责 |
|---|---|
| `js/alerts.js`（新建） | 规则引擎：`Alerts.checkAll()`（遍历 enabled 提醒 → 拉窗口 K 线 → 穿越判定 → 冷却/免打扰过滤 → 写历史 + 调原生通知）；`Alerts.add/remove/toggle`；供 UI 与原生层调用 |
| `js/api.js` | `fetchKlines` 加可选 startTime 参数 |
| `js/views/kline.js` | K 线页顶栏加铃铛按钮 → 底部弹层"设提醒"（方向二选一 + 目标价输入 + 确认）；复用 sheet 样式（`.kl-sheet` 族），或按美化后的新样式体系 |
| `js/views/settings.js` | 提醒管理区：列表（开关/删除）、免打扰时段、一键暂停、触发历史入口 |
| `capacitor/`（APK 阶段） | WorkManager 每日/15min 调度 → WebView 不可见时用 **native 侧最小实现**：直接 OkHttp 调 REST + 本地通知（不要试图在后台唤起 WebView——Android 会杀）；通知点击 deeplink 打开 App 并 `#/kline/<SYM>` |
| `AndroidManifest.xml` | `POST_NOTIFICATIONS`、`FOREGROUND_SERVICE` 不需要（B 方案无前台服务）；通知渠道 `alerts` importance HIGH（横幅） |

**关键架构决策（已定，勿改）**：后台检查逻辑在 **原生侧独立实现**（Kotlin/Java 调 REST + 穿越判定 + 本地通知），**不依赖 WebView 存活**。`js/alerts.js` 的规则语义必须与原生实现一致（穿越判定、冷却、免打扰），建议把"判定纯函数"在 JS 里写一份并留注释标明原生侧要镜像实现；两侧共用 STORE（SharedPreferences/文件）不现实——原生侧只读提醒配置的导出 JSON（App 内修改提醒时同步写一份 `alerts-export.json` 到 Capacitor Files 目录，原生轮询读它），历史写回由原生追加进同一文件，App 前台启动时读回归 STORE。这是 B 方案下最省电可靠的做法。

## 6. 网页开发期验证（打包前）

打包前在网页里验证规则引擎与 UI：
- `js/alerts.js` 加 `Alerts.startPolling(intervalMs)`（`setInterval` 调 `checkAll`，网页开发期用，**不进 APK**——APK 用原生 WorkManager）
- 设置页临时入口"立即检查一次"按钮（调 `checkAll`），便于人工验证穿越/冷却/免打扰
- 单测：`tests/alerts.test.mjs`（穿越判定、冷却、免打扰时段、历史裁断——纯函数，node --test 可测，记得双模式导出）

## 7. 任务拆解（建议顺序）

1. **基线提交**：先提交美化改动（见 §0）
2. **数据模型 + 纯函数**：`js/alerts.js` 判定函数（穿越/冷却/免打扰）+ `tests/alerts.test.mjs`（TDD，手算用例）
3. **API 扩展**：fetchKlines startTime
4. **K 线页设提醒 UI** + 设置页管理区 + 历史
5. **网页轮询 + 立即检查按钮**：浏览器全流程人工验证（设一个 1 分钟内会触发的价 → 等检查 → 看历史/通知 API 调用）
6. **APK 阶段（另行立项也行）**：Capacitor 壳 + 原生 WorkManager 镜像实现 + 通知渠道 + deeplink
7. **验收清单**：设 5 分钟内必触发的提醒 → 收到横幅 → 点通知落 K 线页 → 历史有记录 → 冷却期内不重复 → 免打扰时段只入历史

## 8. 硬约束（同 HANDOFF.md，重申）

- 禁止 ES modules（IIFE + globalThis + 双模式导出）
- file:// 双击可用不被破坏
- 数据源只用 binance.vision
- 测试命令裸 `node --test`
- 实例守卫 / destroy 清理模式照既有视图
- 测量网络用 node fetch（系统代理干扰）
- 台账 `.superpowers/sdd/.../progress.md` 有历史裁定，动手前先读

## 9. 用户偏好备注

- 红涨绿跌（可切换）
- 交互文案中文
- 不做月线（明确拒绝过）
- 自选排序按钮版已裁定接受
- 用户基本只用 APK 功能——所有新 UI 在手机尺寸下验收，桌面只是开发视图

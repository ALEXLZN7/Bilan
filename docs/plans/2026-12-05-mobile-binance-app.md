# 手机版币安风行情 App 施工计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `E:\Binance` 从桌面看板重构为手机优先的币安风行情 App（行情/K线/数据/设置四页，无交易功能）。

**Architecture:** 纯前端静态 SPA，hash 路由四视图；多 js 文件 + 多 `<script>` 标签 + 全局命名空间（不用 ES modules，保 file:// 可开）；指标本地计算，lightweight-charts v5 多窗格渲染；localStorage 持久化；binance.vision 行情专线 + fapi 合约数据（待实测）。

**Tech Stack:** 原生 HTML/CSS/JS、lightweight-charts v5.0.9（本地版）、node:test（单测）、git。

**Spec:** `E:\Binance\docs\specs\2026-12-05-mobile-binance-app-design.md`（本计划与 spec 配套，执行者两份都读）

## Global Constraints

- 项目根 `E:\Binance`，git 仓库（Task 1 建立）
- **禁止 ES modules**：所有 js 用普通 script 加载，挂 `globalThis` 命名空间（`API` / `FMT` / `STORE` / `ROUTE` / `IND` / `Views`）
- REST 基址 `https://data-api.binance.vision/api/v3`；WS `wss://data-stream.binance.vision/stream?streams=...`
- 红涨绿跌默认：UP `#F6465D`、DOWN `#0ECB81`（CSS 变量 `--up` / `--down`，可切换）
- 时区显示 Asia/Shanghai（Intl）
- lightweight-charts v5 API：`chart.addSeries(CandlestickSeries/HistogramSeries/LineSeries, opts, paneIndex)`；time 用秒
- 副图窗格上限 4（不含 VOL）
- 分时 = 1m K 线 + 均价线（逐点 sum(amount)/sum(volume)）
- 测试命令一律 `node --test`（裸命令；Node 26 下 `node --test tests/` 目录参数不再展开）
- 涨跌统计条周期固定：今日 / 7天 / 30天 / 90天 / 180天 / 1年

## Review Focus

1. **file:// 直开**：每轮改动后双击 index.html 必须仍能完整渲染，控制台零报错（各 UI 任务验证步均含此项）
2. **WS 订阅串台**：切币种/周期/离开页面后，旧流的消息不得写入新币种状态——每个视图切换时必须 `unsubscribe` 全部旧流
3. **指标边界**：K 线数量少于指标周期时输出 `null` 占位，不得出现 `NaN` / `Infinity` / 抛错（Task 2 测试钉死）
4. **localStorage 异常**：隐私模式或配额满时 `STORE` 不得抛错阻断渲染，静默降级为内存态（Task 3 测试钉死）
5. **手机触控**：K 线图上双指缩放不得同时滚动页面——`handleScroll`/`handleScale` 配置 + `touch-action` 处理（Task 5 验证步含手机模拟触控检查）

---

### Task 1: 基建——git 仓库 + 代码拆分（行为不变）

**Files:**
- Create: `.gitignore`、`js/api.js`、`js/format.js`、`js/app-legacy.js`
- Modify: `index.html`、`app.js`（拆分后删除原文件）
- Test: 浏览器手验（无单测——纯搬运重构）

**Interfaces:**
- Produces: `globalThis.API`（`fetchKlines(symbol, interval, limit)` / `fetch24hr()` / `fetchPrices()` / `openWS(streams, onMsg, onState)`，均返回值/句柄）；`globalThis.FMT`（`fmtPrice(n)` / `fmtCompact(n)` / `fmtPct(n)`）

- [ ] **Step 1: git init + 基线提交**

```powershell
git init
git add -A
git commit -m "baseline: desktop dashboard before mobile refactor"
```

- [ ] **Step 2: 拆分**

从现有 `app.js` 原样搬移：REST/WS 封装 → `js/api.js`；格式化函数 → `js/format.js`；其余 UI/图表逻辑 → `js/app-legacy.js`。三个文件均以 `(function(){ ... globalThis.XXX = {...}; })()` 挂命名空间。`index.html` 按顺序引入三个 script。搬家不改逻辑、不改函数体。

- [ ] **Step 3: 浏览器验证行为不变**

in-app browser 打开 `E:\Binance\index.html`：K 线 + 成交量 + 主流币列表渲染、WS 状态点 dot-open、console 零 error。同法 `file://` 路径开一次确认不受影响。

- [ ] **Step 4: Commit**

```powershell
git add -A
git commit -m "refactor: split app.js into api/format/app-legacy modules"
```

---

### Task 2: 指标计算库（TDD，纯函数）

**Files:**
- Create: `js/indicators.js`
- Test: `tests/indicators.test.mjs`

**Interfaces:**
- Consumes: K 线规范化数组 `{ time, open, high, low, close, volume }[]`
- Produces: `globalThis.IND`，统一签名 `calcXXX(klines, params?) -> { time, value }[]`（不足周期处 value 为 `null`）：`calcMA(k, n)`、`calcEMA(k, n)`、`calcBOLL(k, n=20, mult=2)`（返回 `{mid, upper, lower}` 三条）、`calcSAR(k)`、`calcVWAP(k)`（均价线）、`calcMACD(k)`(12/26/9，`{dif, dea, hist}`)、`calcRSI(k)`(6/12/24 三条)、`calcKDJ(k)`(9/3/3，`{k, d, j}`)、`calcOBV(k)`、`calcWR(k)`(10/6)、`calcStochRSI(k)`(14/14/3/3，`{k, d}`)、`calcATR(k, 14)`、`calcCCI(k, 14)`。全库无 DOM 依赖。

`js/indicators.js` 骨架（双模式，浏览器与 node:test 共用一份源码）：

```js
(function (global) {
  function calcMA(k, n) { /* 实现体 */ }
  // ...其余指标
  const IND = { calcMA, calcEMA, calcBOLL, calcSAR, calcVWAP, calcMACD,
                calcRSI, calcKDJ, calcOBV, calcWR, calcStochRSI, calcATR, calcCCI };
  global.IND = IND;
  if (typeof module !== 'undefined') module.exports = IND;
})(globalThis);
```

- [ ] **Step 1: 写失败测试** `tests/indicators.test.mjs`——手工可算的小样本，期望值写死：

```js
const test = require('node:test');
const assert = require('node:assert');
const IND = require('../js/indicators.js');

// 构造收盘价 [1,2,3,4,5]，MA(3) 前两点 null，之后 [2,3,4]
test('calcMA windows & null padding', () => {
  const k = [1,2,3,4,5].map((c,i)=>({time:i, close:c, open:c, high:c, low:c, volume:1}));
  const ma = IND.calcMA(k, 3);
  assert.strictEqual(ma[0].value, null);
  assert.strictEqual(ma[2].value, 2);
  assert.strictEqual(ma[4].value, 4);
});

test('calcEMA seed=sma, recursive', () => {
  // EMA(3): 种子=前3根均值2，第4根 = 2*(4-2)/3+2 = 3.3333...；第5根 = 2*(5-3.3333)/3+3.3333
  const k = [1,2,3,4,5].map((c,i)=>({time:i, close:c, open:c, high:c, low:c, volume:1}));
  const ema = IND.calcEMA(k, 3);
  assert.strictEqual(ema[2].value, 2);
  assert.ok(Math.abs(ema[3].value - 10/3) < 1e-9);
});

test('calcBOLL mid==MA20, upper==mid+2σ', () => { /* 25 根构造数据断言三线关系 */ });

test('calcRSI(6) known up/down series', () => { /* 全涨序列 RSI=100；涨跌对半=50 */ });

test('calcMACD dif=EMA12-EMA26 逐点相等', () => { /* 断言 dif[i]==ema12[i]-ema26[i] */ });

test('边界: 空数组返回[], 长度<周期全null, 无NaN/Infinity', () => {
  // 对全部 13 个 calcXXX 断言：[] -> []；3 根 -> 全 null；结果无 NaN/Infinity
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tests/`
Expected: FAIL（`Cannot find module '../js/indicators.js'`）

- [ ] **Step 3: 实现 `js/indicators.js`**

逐指标实现；实现顺序 MA → EMA → BOLL → MACD → RSI → KDJ → 其余。VWAP 逐点 `Σ(amount)/Σ(volume)`（amount 用 `volume*close` 代替，现货 klines 有 quoteVolume 字段则直接用）。SAR 用标准 Wilder 递推（af 初始 0.02、上限 0.2）。

- [ ] **Step 4: 跑测试通过**

Run: `node --test tests/`
Expected: PASS（全部）

- [ ] **Step 5: 与币安实盘值抽查比对**

node 脚本拉 BTCUSDT 1d klines 500 根，输出 MA(7)/EMA(7)/RSI(6)/MACD 最后一个值，与 Bismarck 手机币安 App 日线数值比对（允许尾数误差）。不一致则修算法重跑 Step 4。

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: indicator library with node tests (13 indicators)"
```

---

### Task 3: 路由 + 持久化

**Files:**
- Create: `js/router.js`、`js/store.js`
- Test: `tests/store.test.mjs`
- Modify: `index.html`（引入两文件 + `<div id="view-root">` 骨架）

**Interfaces:**
- Consumes: 无
- Produces: `ROUTE.register(name, { render, destroy })`、`ROUTE.go(hash)`、`ROUTE.start()`（解析 `#/markets`、`#/kline/:symbol`、`#/data/:symbol`、`#/settings`，未知路由回 markets，浏览器 popstate/返回键生效）；`STORE.get(key, def)` / `STORE.set(key, val)` / `STORE.reset()`，键名 `watchlist`（`string[]`，默认 `['BTCUSDT','ETHUSDT','BNBUSDT']`）、`indicatorCfg`（主图单选 + 副图数组，默认 `{ main:'MA', subs:['VOL'] }`）、`colorScheme`（`'red-up' | 'green-up'`，默认 red-up）

- [ ] **Step 1: 写失败测试** `tests/store.test.mjs`：注入假 storage（Map 模拟）断言 get/set 持久化、get 默认值、set 传入非法 JSON 不崩、reset 清空；存储抛异常（模拟隐私模式）时静默降级内存态不抛错。

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tests/`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `js/store.js` 与 `js/router.js`**

store 用可注入 storage（`STORE._backend` 可替换，默认 localStorage，异常 try/catch 降级）；router 纯浏览器代码（node 测不到不测），核心：`location.hash` 解析为 `{name, params}`、视图切换时先调旧视图 `destroy()` 再渲染新视图。

- [ ] **Step 4: 跑测试通过**

Run: `node --test tests/`
Expected: PASS

- [ ] **Step 5: 浏览器验证 hash 行为**：手改 hash 到四个路由，确认 `ROUTE.start()` 正确分派 + 返回键回退（in-app browser `navigate` 验证）。

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: hash router + localStorage store with graceful fallback"
```

---

### Task 4: 行情页（首页列表 + 搜索）

**Files:**
- Create: `js/views/markets.js`、`css/markets.css`
- Modify: `index.html`、`js/app-legacy.js`（删掉旧列表逻辑，路由接管首页）
- Test: 浏览器验证

**Interfaces:**
- Consumes: `API.fetch24hr()`（全市场 24h 数组）、`API.openWS(['!miniTicker@arr'], onMsg)`、`STORE.get('watchlist')`、`FMT.*`、`ROUTE`
- Produces: 搜索框点击 → 内联搜索面板（`API.fetchPrices()` 全量过滤前 12 条，点击进 `#/kline/<sym>`）；列表行点击同跳转；星标切换自选（写 `STORE`）。24h 成交额排序，列表行结构 `{symbol, last, pct, quoteVolume}`

- [ ] **Step 1: 实现列表渲染与页签**（自选 | 现货；自选空态提示）

- [ ] **Step 2: 接 WS 实时刷新**——`!miniTicker@arr` 每 tick 只更新命中的行（按 symbol 查 DOM 节点改文本，不整表重绘）；视图 `destroy()` 时关闭 WS

- [ ] **Step 3: 浏览器验证**

打开 `#/markets`：列表渲染、价格跳动、搜索 BTC → 跳转 K线页、星标增删自选且刷新后保留、返回键回列表。console 零 error。

- [ ] **Step 4: Commit**

```powershell
git add -A
git commit -m "feat: markets page with search, watchlist tabs, live ticker"
```

---

### Task 5: K线页骨架（价格头部 + 周期条 + 图表）

**Files:**
- Create: `js/views/kline.js`、`css/kline.css`
- Modify: `index.html`、`style.css`（`--up/--down` 变量搬入 :root）

**Interfaces:**
- Consumes: `API.fetchKlines(sym, itv, 500)`、`API.openWS([sym@kline_itv])`、`IND.calcMA`（分时均价线暂用 `IND.calcVWAP`）、`ROUTE`（`:symbol` 参数）
- Produces: 周期条状态（分时/15分/1小时/4小时/日线/更多弹层 5m/30m/6h/12h/1周）映射到 API interval（分时→1m）；图表句柄 `page.chart`（主图 pane0 + VOL pane1）；头部实时价 + 24h 参数（来自 klines ticker WS）。**CNY 折算**：`fetch('https://open.er-api.com/v6/latest/USD')` 取 `rates.CNY`，1 小时缓存，失败则隐藏折算行

- [ ] **Step 1: 静态结构**——顶栏（返回/币对名/星标）、价格头部、周期条 DOM

- [ ] **Step 2: 图表初始化**——v5 API 多窗格：主图蜡烛（UP/DOWN 色、Asia/Shanghai tickMarkFormatter）+ pane1 成交量 `setHeight(100)`；`handleScale/handleScroll` 按 Review Focus 5 配置（图表区域 `touch-action: none`，页面其余部分正常滚动）

- [ ] **Step 3: 数据与实时**——按当前周期拉 500 根 → setData；WS kline 流增量更新最后一根蜡烛与头部价格；切周期/切币先 `destroy` 旧流与旧 chart

- [ ] **Step 4: CNY 折算**——上述汇率逻辑，失败静默隐藏

- [ ] **Step 5: 浏览器验证**

`#/kline/BTCUSDT`：头部数值对、切周期图重载、分时显示均价线、WS 现价跳动、返回键回列表、切到 ETHUSDT 无旧币数据残留。console 零 error。

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: kline page skeleton with intervals, chart, CNY conversion"
```

---

### Task 6: 指标接入 K线页（快切条 + 设置弹层 + 多副图）

**Files:**
- Modify: `js/views/kline.js`、`css/kline.css`
- Create: 无新文件（弹层 DOM 在 kline.js 内生成）

**Interfaces:**
- Consumes: `IND.*` 全部指标、`STORE.get('indicatorCfg')`
- Produces: 指标快切条（MA EMA BOLL MACD RSI KDJ …横滑）；指标设置底部弹层（主图单选：MA/EMA/BOLL/SAR/AVL/VWAP；副图多选：VOL 固定 + MACD/RSI/KDJ/OBV/WR/StochRSI/ATR/CCI，勾选上限 4）；配置写回 `STORE.set('indicatorCfg', ...)` 全局生效

- [ ] **Step 1: 主图叠加**——按 cfg 单选渲染对应指标线组（MA 三线黄/白/紫、BOLL 三线、SAR 点线用 LineSeries 空值分段），值域标签用币安样式显示在图上方

- [ ] **Step 2: 副图窗格**——VOL 固定 pane1；勾选的副图指标依次分配新 pane（`chart.addSeries(..., paneIndex)` + `setHeight(80)`），超 4 个时弹层里禁选

- [ ] **Step 3: 弹层与持久化**——快切条与弹层联动，勾选即存即渲染

- [ ] **Step 4: 浏览器验证**——开 MACD+RSI+KDJ 三窗格渲染正确、切周期后指标跟随刷新、改配置后刷新页面配置保留、500 根数据下滚动不卡（帧率目测）。console 零 error。

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: indicator wiring with config sheet and multi-pane sub charts"
```

---

### Task 7: 涨跌统计条

**Files:**
- Modify: `js/indicators.js`、`js/views/kline.js`、`css/kline.css`
- Test: `tests/indicators.test.mjs` 追加统计函数测试

**Interfaces:**
- Consumes: `API.fetchKlines(sym, '1d', 366)`（含今日实时更新）
- Produces: `IND.calcPeriodChange(klines, days)`（`days` 取 0/7/30/90/180/365；0 表示今日，ref 为昨收；返回 `{time, value}`，value 为小数涨幅）→ K线页统计条调用；今日档随 WS 实时刷新；复用红绿配色

- [ ] **Step 1: 在 `js/indicators.js` 实现统计计算并同步进 `IND` 与 `module.exports`**（`(last - ref) / ref`，ref 为 N 天前收盘；今日 ref 为昨收）

- [ ] **Step 2: 写测试**——构造已知序列断言六档数值（node --test）

- [ ] **Step 3: 跑测试**

Run: `node --test tests/`
Expected: PASS

- [ ] **Step 4: 接入页面 + 浏览器验证**（六档渲染、今日档随 WS 跳动）

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: period change stats bar (1d/7d/30d/90d/180d/1y)"
```

---

### Task 8: 数据页（fapi 实测 → 多空/主动买卖/持仓量）

**Files:**
- Create: `js/views/data.js`、`css/data.css`
- Modify: `index.html`

**Interfaces:**
- Consumes: `ROUTE`、`FMT`（图表建图由本任务自建助手，见 Produces）
- Produces: `#/data/<SYMBOL>` 三张折线图 + 时间档切换（15分/1小时/4小时/1天）。图表实现：本任务内自建轻量 `makeLineChart(el)` 助手（单窗格 LineSeries，不复用 kline 页的多窗格图）。fapi 可用：`GET fapi.binance.com/futures/data/globalLongShortAccountRatio`（多空账户比）、`/futures/data/takerlongshortRatio`（主动买卖比）、`/fapi/v1/openInterestHist`（持仓量），period 参数直接映射档位，limit=30。fapi 不可用：降级为现货 taker 买卖量（klines 第 9 字段 `takerBuyBaseVolume`，算占比折线），另两张隐藏，页面顶部标注「现货口径」

- [ ] **Step 1: fapi 直连实测**

```powershell
Invoke-WebRequest -Uri "https://fapi.binance.com/fapi/v1/ping" -UseBasicParsing -TimeoutSec 10
```

Expected: `200 {}` → 走 fapi；超时/连接失败 → 记录结论，走降级分支。

- [ ] **Step 2: 按实测结论实现数据拉取与图表**（降级分支同样要完成，代码里 `FAPI_OK` 常量切换）

- [ ] **Step 3: 浏览器验证**——三图渲染（或降级单图+口径标注）、切档重载、切币种跟随。console 零 error。

- [ ] **Step 4: Commit**

```powershell
git add -A
git commit -m "feat: data page (fapi long/short, taker, OI) with spot fallback"
```

---

### Task 9: 设置页

**Files:**
- Create: `js/views/settings.js`、`css/settings.css`
- Modify: `index.html`、`style.css`（`colorScheme` 切 `--up/--down` 变量 + 图表重绘信号）

**Interfaces:**
- Consumes: `STORE`（colorScheme / watchlist / indicatorCfg / reset）
- Produces: 涨跌色切换（即时生效：换 CSS 变量 + 派发 `schemechange` 事件，kline 图监听重建）；自选管理（长按/按钮删除、上下移）；数据源说明文案；清空缓存（二次确认）

- [ ] **Step 1: 实现四组设置项**

- [ ] **Step 2: 浏览器验证**——切色后列表/K线/统计条全部换色、删除自选同步到行情页、清空后恢复默认。console 零 error。

- [ ] **Step 3: Commit**

```powershell
git add -A
git commit -m "feat: settings page with color scheme, watchlist mgmt, reset"
```

---

### Task 10: PWA（manifest + 图标 + 局域网验收准备）

**Files:**
- Create: `manifest.webmanifest`、`icons/icon-192.png`、`icons/icon-512.png`
- Modify: `index.html`（manifest link + theme-color meta + viewport 检查）

**Interfaces:**
- Consumes: 无
- Produces: 可安装 PWA（手机「添加到主屏幕」全屏运行）。图标生成：node 脚本或 canvas 离屏绘制 K 线风格图标输出 PNG（不引外部依赖）。**不做 service worker**（行情在线才有意义，离线无价值）

- [ ] **Step 1: 写 manifest**（name `Binance行情`、display standalone、theme_color `#0B0E11`、icon 两档）

- [ ] **Step 2: 生成图标 PNG 并落盘**

- [ ] **Step 3: 局域网托管验证**——`python -m http.server 8000 --directory E:\Binance` 起服务，in-app browser 开 `http://<本机局域网IP>:8000`，确认 PWA manifest 被浏览器接受（无报错）、页面功能正常

- [ ] **Step 4: file:// 回归**——双击 index.html 确认仍完整可用（PWA 链接失效属预期，不影响功能）

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: PWA manifest, icons, LAN hosting verified"
```

---

### Task 11: 手机验收（与 Bismarck 协同）

**Files:** 无新代码（发现问题则按 Task 归属修复后重新验收）

- [ ] **Step 1: 起 LAN 服务**并给出访问地址与二维码（或直接给 URL）

- [ ] **Step 2: 手机连通确认**——Bismarck 手机（流量网络，非 WiFi 也测一次）打开各页；验证 binance.vision 在手机网络下直连（这是 spec 的「无需代理」核心验收）

- [ ] **Step 3: 功能清单逐项过**——行情列表/搜索/自选/K线全周期/指标弹层/数据页/设置页/加主屏幕全屏

- [ ] **Step 4: 问题清单修复 → 复验 → Commit**

- [ ] **Step 5: 验收通过后**——报告 Bismarck：网页版手机 App 完结，询问是否进入 APK 打包阶段（另行立项，Capacitor）

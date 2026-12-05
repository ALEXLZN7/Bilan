# 手机版币安风行情 App · 设计文档

日期：2026-12-05
状态：已获口头设计批准，待 Bismarck 审阅本文档
前身：`crypto-dashboard` 网页版看板（已交付验收，本项目在其基础上重构）

## 1. 目标与边界

**目标**：做一个手机优先的行情 App，界面与币安 App 行情部分几乎一致，**无交易功能**，数据全程无需代理。第一步以手机全屏网页（PWA）交付，验收通过后再打包成真 APK（Capacitor，另行立项）。

**硬约束**：
- 数据源仅限公开行情接口，优先 binance.vision 专线（已实测电脑直连稳定）
- file:// 或局域网静态托管即可运行；无需服务器、无需 API key
- 手机浏览器（Chrome/Edge Android）为主要运行环境
- 红涨绿跌为默认色（可切换）

**明确不做**：信息页、广场页（币安内部内容）；资金流向的大单/中单/小单拆分（内部数据）；任何交易、登录、资产功能。

## 2. 架构

纯前端静态 SPA，原生 HTML/CSS/JS，无框架：

- **代码位置**：仍为 `<LOCAL>\crypto-dashboard\`，重构为多视图结构。`app.js` 拆分为模块文件（data / indicators / views / ui），`index.html` 为唯一入口
- **路由**：hash 路由（`#/markets`、`#/kline/BTCUSDT`、`#/data/BTCUSDT`、`#/settings`），支持手机返回键/前进后退
- **图表**：lightweight-charts v5 本地版（已有），多窗格（主图 + VOL + 副图指标）
- **指标计算**：自写 JS 函数库（MA/EMA/BOLL/SAR/VWAP/AVL、MACD/RSI/KDJ/OBV/WR/StochRSI/ATR/CCI），输入 K 线数组、输出逐点数组，与 lightweight-charts 的 LineSeries 对接
- **持久化**：localStorage —— 自选列表、指标开关配置（每币种全局一份）、涨跌色偏好
- **PWA**：`manifest.webmanifest` + 图标 + meta，加到主屏幕全屏运行。不做离线缓存（行情在线才有意义）
- **数据层**：REST 基址 `https://data-api.binance.vision/api/v3`；WS `wss://data-stream.binance.vision/stream?streams=...` 组合流；指数退避重连（沿用现有实现）

## 3. 页面设计

### 3.1 行情页 `#/markets`（首页）
- 顶部搜索框 → 搜索页（全量 USDT 交易对、模糊过滤、点击进 K线页）
- 页签：**自选 | 现货**
  - 自选：localStorage 里的币对，空状态提示引导添加
  - 现货：全市场 USDT 交易对，按成交额降序，可按涨跌幅排序
- 行元素：币对名 / 最新价 / 24h 涨跌幅 / 24h 成交额，WS `!miniTicker@arr` 实时刷新
- 数据获取：`/api/v3/ticker/24hr` 一次全量拉取 + 内存缓存（周期性刷新）

### 3.2 K线页 `#/kline/<SYMBOL>`（核心）
自上而下：
1. **顶栏**：返回、币对名（点击可切换）、自选星标
2. **价格头部**：大字现价（实时跳动）、折算 CNY（用 USDT/CNY 汇率，来源见 §5）、24h 涨跌幅；右侧两列：24h 最高价、最低价、成交量(币)、成交额(USDT)
3. **周期条**：分时 | 15分 | 1小时 | 4小时 | 日线 | 更多▾
   - 分时 = 1m K 线 + 均价线；「更多」弹层给 5m/30m/6h/12h/1周
4. **主图**：蜡烛图；叠加指标单选切换 MA(7/25/99) / EMA / BOLL / SAR / AVL / VWAP
5. **副图窗格**（可多开，滚动显示）：
   - VOL 固定首格；MACD / RSI / KDJ / OBV / WR / StochRSI / ATR / CCI 可勾选追加，各占独立窗格
6. **指标快切条**：MA EMA BOLL MACD RSI KDJ … 横滑；点击弹**指标设置底部弹层**（主图指标组 / 副图指标组，勾选块样式，同币安）
7. **涨跌统计条**：今日 | 7天 | 30天 | 90天 | 180天 | 1年（用日 K 计算，含今日实时）
8. **无买入/卖出按钮**

### 3.3 数据页 `#/data/<SYMBOL>`
- 时间档切换：15分 | 1小时 | 4小时 | 1天
- 图表（合约公开数据，若 fapi 可用）：
  - 多空账户比（global long/short account ratio，折线）
  - 主动买卖量比 taker buy/sell volume（折线或柱）
  - 持仓量 open interest history（折线）
- **fapi 降级方案**（fapi 直连不通时）：用现货 K 线的 taker buy volume（klines 字段自带）绘制「现货主动买卖量」，页面注明口径；多空账户比、持仓量隐藏
- 页面顶部标注数据口径为合约（或现货），与币安 App 资金流向口径不同

### 3.4 设置页 `#/settings`
- 涨跌色：红涨绿跌（默认）/ 绿涨红跌
- 自选管理：拖拽排序、删除
- 数据源说明（binance.vision 专线声明）
- 清空缓存/重置配置

## 4. 指标规格

主图（单选）：MA(7/25/99)、EMA(7/25/99)、BOLL(20,2)、SAR、AVL（均价线）、VWAP
副图（多选，每项独立窗格）：

| 指标 | 参数 | 说明 |
|---|---|---|
| VOL | — | 成交量柱，红绿按涨跌 |
| MACD | 12/26/9 | DIF/DEA 线 + 柱 |
| RSI | 6/12/24 | 三线 |
| KDJ | 9/3/3 | K/D/J 三线 |
| OBV | — | 单线 |
| WR | 10/6 | 两线 |
| StochRSI | 14/14/3/3 | K/D 两线 |
| ATR | 14 | 单线 |
| CCI | 14 | 单线 |

实现：统一签名 `calcXXX(klines, params) -> { name, data: [{time, value}[]], colors }`，输出直接喂 `chart.addSeries(LineSeries, opts, paneIndex)`。分时图均价线 = sum(amount)/sum(volume) 逐点累计。

## 5. 数据接口清单

| 用途 | 接口 | 说明 |
|---|---|---|
| K线 | GET /api/v3/klines | 500 根/次，向前翻页 limit+endTime |
| 全市场 24h | GET /api/v3/ticker/24hr | 行情列表一次拉取 |
| 搜索 | GET /api/v3/ticker/price | 已有实现复用 |
| 实时 | WS !miniTicker@arr + <symbol>@kline_<interval> | 组合流 |
| CNY 折算 | USDT/CNY 汇率 | 尝试免费汇率 API（如 exchangerate-api 开源镜像），不通则隐藏折算行或手动设置 |
| 合约数据 | fapi.binance.com /futures/data/*、openInterest | **未验证直连**，第一项任务实测；不通走降级 |

## 6. 施工顺序

1. **fapi 直连实测**（决定数据页口径）—— CNY 汇率源顺带验证
2. **盘面核心**：hash 路由骨架 → 行情页 → K线页（头部/周期/主图/副图/弹层/统计条），占 ~70% 工作量
3. **数据页**
4. **设置页 + PWA（manifest/图标）**
5. **手机验收**：Bismarck 手机浏览器实测（直连、各页功能、加主屏幕）；验收通过后另起 Capacitor 打包项目

## 7. 风险与对策

- **fapi 被墙** → 已定降级方案（现货 taker 口径）
- **指标计算错误** → 每个指标函数用币安 App 同周期数值人工比对抽查
- **手机性能**：500 根 K 线 + 多窗格 lightweight-charts 在手机 Chrome 可承受；副图窗格上限设 4 个
- **file:// 下的 PWA 限制**：manifest 需要 http(s) 托管才生效——手机验收阶段用 `python -m http.server` 局域网托管解决；file:// 双击仍可用于电脑

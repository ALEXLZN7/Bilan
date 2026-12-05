# 价格提醒系统 · 实施计划（B 方案）

> 交接对象：ChatGPT
> 前序文档：`E:\Binance\HANDOFF.md`（项目约束、架构、数据链路——**动手前必读**）
> 日期：2026-12-05
> 需求人：Bismarck

---

## 0. 网页与 Android 基线

网页在 `E:\Binance` 的 `mobile-app` 分支，当前入口样式版本为 `mobile-nav-3`。APK 使用已有的本地 Capacitor 工程 `<LOCAL-ANDROID>\Binance-Android`，包名 `local.marketboard.binance`。

实现前核对 `git status --short` 和 `git diff`，记录网页和 APK 基线。现有未提交改动包含已经验收的导航和视觉调整。将提醒功能与现有改动分别审阅，提交时按确认的文件范围暂存。

## 1. 目标

给 App 增加价格提醒：满足条件时发**系统横幅通知**。目标环境是 APK（Capacitor 打包后），开发期在网页里用轮询逻辑先行验证。

用户已选定 **B 方案**，由 WorkManager 执行周期轮询，周期最短 15 分钟。系统会根据省电、网络限制和负载调整实际运行时刻。正式版通过原生 Worker 拉取行情并发布本地通知。 [WorkManager 周期任务](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started/define-work#schedule_periodic_work)

## 2. 技术核心：穿越检测（弥补 15 分钟粒度）

按币种拉取检查窗口内已经收盘的 1 分钟 K 线，然后按开盘时间从旧到新处理。每根线用前一根的收盘价和本根的最高、最低价判断是否穿越。

```
触发条件（跌破 X）= 本根 low <= X 且 前一收盘价 > X
触发条件（涨破 X）= 本根 high >= X 且 前一收盘价 < X
```

已收盘 K 线的高低价可发现两次轮询之间触线后又返回的情况。初次检查用创建时所在分钟的收盘价作为基线，从下一根完整 K 线开始判定。此后从 `lastCheckAt + 1` 继续，按交易所的 `limit` 上限分页，去掉重复和未收盘的线。行情请求失败或出现缺口时，把游标留在最后一根已连续处理的 K 线上，下一轮补查。

每处理完一根 K 线，就将收盘时间和收盘价成对保存为 `lastCheckAt`、`lastCheckPrice`。冷却、免打扰和暂停按原规则决定通知或记历史，检查游标仍随成功处理的 K 线推进。触发历史记录 K 线时间、检测到的阈值和可取得的行情值，避免将 K 线收盘价标成精确触线价。

`js/api.js` 的 `fetchKlines` 增加可选的毫秒 `startTime`、`endTime` 参数，保留原三参数调用。原生实现用相同的时间单位和已收盘条件。 [币安现货 K 线接口](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints#klinecandlestick-data)

## 3. 第一批功能范围（本计划实施）

1. **到价提醒**：跌破 / 涨破目标价
2. **接近提醒**：距目标价 ±0.5%（可调常量）时先发一条"接近中"，到价再发正式触发——两级各算一条，冷却独立
3. **冷却时间**：同一提醒触发后默认 4 小时内不重复（提醒级可调，存于提醒对象）
4. **免打扰时段**：默认 23:00–08:00 静默（触发只入历史不发通知）；用户可关
5. **触发历史**：设置页显示时间、币种、类型、目标价和可取得的行情值，保留最近 100 条。
6. **点通知直达**：通知点击 → App 打开落在该币 K 线页（`#/kline/<SYM>`）
7. **一键暂停全部**：设置页总开关对应 `alertsMeta.paused`，暂停期间照常检查并写入历史。
8. **批量检查**：按币种合并 enabled 的提醒，同一币种共享覆盖各提醒游标的 K 线窗口。接近态可另取批量现价，涨破和跌破仍使用 K 线窗口。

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
  lastCheckAt: null,          // 最后处理的已收盘 K 线的收盘时间（毫秒）
  lastCheckPrice: null,       // 同一根 K 线的收盘价
}
// 每条提醒各自保存游标。新建时从 createdAt 所在分钟开始初始化。

// STORE.get('alertHistory')  默认 []，unshift 新记录，超 100 条裁断
// { id, alertId, symbol, kind:'fire'|'proxy', target, observedPrice, barCloseAt, at }

// STORE.get('alertsMeta')  { paused:false, dndStart:'23:00', dndEnd:'08:00', dndEnabled:true }
```

## 5. 模块与文件

| 文件 | 职责 |
|---|---|
| `js/alerts.js`（新建） | 网页规则与调试入口。`Alerts.checkAll()` 拉取窗口 K 线并按规则写历史，`Alerts.add/remove/toggle` 供网页界面调用。APK 界面通过 Capacitor 桥接使用原生提醒状态 |
| `js/api.js` | `fetchKlines` 支持可选毫秒 `startTime`、`endTime` |
| `js/views/kline.js` | K 线页顶栏加铃铛按钮 → 底部弹层"设提醒"（方向二选一 + 目标价输入 + 确认）；复用 sheet 样式（`.kl-sheet` 族），或按美化后的新样式体系 |
| `js/views/settings.js` | 提醒管理区：列表（开关/删除）、免打扰时段、一键暂停、触发历史入口 |
| `Binance-Android/android/app` | 注册一个唯一的周期任务，将重复间隔设为 15 分钟。Worker 原生调用 REST 并发送本地通知。点击通知后打开 App，并将 `#/kline/<SYM>` 交给前台路由 |
| `Binance-Android/android/app/src/main/AndroidManifest.xml` | 声明 `POST_NOTIFICATIONS`，Android 13+ 在前台运行时申请。`alerts` 通知渠道初始为 `IMPORTANCE_HIGH`，实际横幅由系统和频道设置决定 |

浏览器用 STORE 验证纯规则。APK 的提醒配置、游标和历史由原生层统一读写，界面通过 Capacitor 桥接增删提醒及读取状态，Worker 直接使用同一份应用私有状态。对界面写入和 Worker 更新进行串行化，并原子保存配置与游标，避免整份 JSON 后写覆盖先写。网页与原生共享同一组穿越、冷却和免打扰测试用例。原生检查以历史记录和通知发送状态区分系统权限拒绝、渠道静默和业务静默。 [Android 通知权限](https://developer.android.com/develop/ui/views/notifications/notification-permission)

## 6. 网页开发期验证（打包前）

打包前在网页里验证规则引擎与 UI：
- `js/alerts.js` 加 `Alerts.startPolling(intervalMs)`，普通浏览器开发期运行 `setInterval`，APK 内由原生 Worker 检查。
- 设置页临时入口"立即检查一次"按钮（调 `checkAll`），便于人工验证穿越/冷却/免打扰
- 单测：`tests/alerts.test.mjs`（穿越判定、冷却、免打扰时段、历史裁断——纯函数，node --test 可测，记得双模式导出）

## 7. 任务拆解（建议顺序）

1. **确认基线**：记录当前美化网页和对应 APK，复核改动范围（见 §0）。
2. **数据模型与纯函数**：`js/alerts.js` 判定函数与 `tests/alerts.test.mjs`，覆盖创建时基线、瞬间越界后回撤、失败重试游标、冷却、跨午夜免打扰和历史裁断。
3. **API 扩展**：`fetchKlines` 支持毫秒时间范围，验证原有调用。
4. **K 线页设提醒 UI** + 设置页管理区 + 历史
5. **网页轮询 + 立即检查按钮**：浏览器全流程人工验证（设一个 1 分钟内会触发的价 → 等检查 → 看历史/通知 API 调用）
6. **APK 阶段**：在现有 Capacitor 工程实现原生规则、持久化、WorkManager、通知权限和路由。
7. **即时功能验收**：用调试入口触发一次原生检查，构造已越界的 K 线，检查横幅、历史、通知点击落 K 线、冷却和免打扰。拒绝通知权限时检查历史仍能写入。
8. **后台验收**：真机授权通知后退到后台，等待实际的 WorkManager 执行并查看日志和记录，再验证间隔内越界并回撤的场景。以实际调度结果记录延迟。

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

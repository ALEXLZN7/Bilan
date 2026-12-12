# 币澜 Bilan

[English](README.en.md) | [日本語](README.ja.md) | 简体中文

手机优先的加密货币行情查看器（Android APK）。**非官方项目，与 Binance（币安）无任何关联**；行情数据来自币安公开数据接口（binance.vision），本项目只读行情、不提供任何交易功能。

![License](https://img.shields.io/badge/license-MIT-green)

## 功能

- **液态玻璃外观**：默认启用深色玻璃界面，导航、K 线周期与提醒保存按钮使用局部 WebGL2 折射；设置中可切回经典深色，不支持时回退至 CSS 外观
- **行情页**：自选 / 现货全市场列表，实时价格（WebSocket 推送），24h 涨跌与成交额，任意 USDT 交易对搜索
- **K 线页**：分时 / 15分 / 1小时 / 4小时 / 日线 / 周线等 11 档周期；主图 MA / EMA / BOLL / SAR / 均价线；副图 VOL / MACD / RSI / KDJ / OBV / WR / StochRSI / ATR / CCI（本地计算）；今日至 1 年涨跌统计条
- **数据页**：多空与主动买卖数据（合约接口不可达时自动降级为现货口径），自选币快切条
- **设置页**：红涨绿跌 / 绿涨红跌切换、自选管理、数据源说明、一键清空
- **价格提醒**：到价提醒（含接近预警）、穿越检测不漏报、冷却时间、免打扰时段、触发历史、点通知直达 K 线页
- **PWA / APK**：网页可直接使用；打包后为独立安卓应用

## 免责声明

- 本项目是个人学习性质的非官方行情查看器，与 Binance Holdings Ltd. 无关联、无合作、无授权关系
- 行情数据来自币安公开数据端点（`binance.vision`），数据准确性与及时性不作保证
- 本应用不提供交易、转账或任何资产操作功能，不接触用户资产
- 「Binance / 币安」为其所有者的商标，本项目仅在描述数据来源时作事实性提及

## 仓库结构

```
├── index.html / style.css / js/ / css/   网页端（纯静态 SPA，无构建步骤）
├── tests/                                node --test 单元测试
├── licenses/                             第三方开源许可（TradingView Lightweight Charts 等）
├── icons/                                PWA 图标（node icons/gen-icons.js 重新生成）
└── android/                              Capacitor 安卓工程
    ├── android/                          原生工程（Gradle）
    ├── scripts/                          同步 / 构建 / 校验 / 引导脚本
    └── notices/                          安卓侧开源许可汇总
```

## 网页端开发

```powershell
# 直接打开
index.html

# 或局域网托管（手机同网访问）
python -m http.server 8018 --directory .
# 单元测试
node --test
```

数据全程走 `binance.vision` 公开行情专线（REST + WebSocket），无需代理、无需 API key。硬性约束：**不使用 ES modules**，file:// 双击必须可用。

## 安卓 APK 构建

构建需要本地工具链（JDK 21、Android SDK 36、Gradle 8.14.3、Capacitor 8.6.3）。工具链放在仓库根的 `.toolchain/`（gitignored，不随仓库分发），可用环境变量 `BILAN_TOOLCHAIN` 指向其他位置。`android/scripts/` 内含工具链引导脚本（`download*.mjs` / `extract-sdk.mjs`，从官方源下载并校验 SHA-1）。

```powershell
cd android
npm install
npm run sync          # 从仓库根同步网页资产到 www/ 并 cap sync
npm run build -- --test   # Gradle 构建 + JUnit（提醒规则用例）
npm run verify        # 校验签名 / 包名 / 内置资源一致性，产物复制到 android/dist/
```

调试签名打包：`android/dist/Bilan-<version>-debug.apk`。覆盖安装需同一包名与签名。

## License

本项目代码以 [MIT](LICENSE) 发布。第三方组件：TradingView Lightweight Charts（Apache 2.0，见 `licenses/`）、Capacitor（MIT）、Android 平台组件（见 `android/notices/`）。

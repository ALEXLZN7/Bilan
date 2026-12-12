# Bilan (币澜)

[简体中文](README.md) | [日本語](README.ja.md) | English

A mobile-first cryptocurrency market viewer (Android APK). **Unofficial project — not affiliated with Binance in any way**; market data comes from Binance's public data endpoints (binance.vision). View-only: this project provides no trading functionality.

![License](https://img.shields.io/badge/license-MIT-green)

## Features

- **Liquid glass appearance**: enabled by default, with local WebGL2 refraction on navigation, K-line interval controls and the alert-save button; switch back to Classic Dark in Settings, with CSS fallback when WebGL2 is unavailable
- **Markets**: watchlist / full spot market list, live prices (WebSocket push), 24h change & volume, search across all USDT pairs
- **K-line**: 11 intervals (line, 5m … 1w); overlays MA / EMA / BOLL / SAR / average price; sub-panes VOL / MACD / RSI / KDJ / OBV / WR / StochRSI / ATR / CCI (computed locally); period change stats (today → 1 year)
- **Data**: long/short & taker-buy data (auto-degrades to a spot-based metric when the futures API is unreachable), watchlist quick-switcher
- **Settings**: red-up/green-down or green-up/red-down scheme, watchlist management, data source notes, one-tap reset
- **Price alerts**: threshold alerts with crossing detection (no missed triggers), proximity pre-alerts, cooldowns, do-not-disturb window, alert history, tap-to-open on the K-line page
- **PWA / APK**: usable directly as a web page; packaged as a standalone Android app

## Disclaimer

- This is a personal, unofficial market viewer. It has no affiliation, cooperation, or authorization relationship with Binance Holdings Ltd.
- Market data comes from Binance's public data endpoint (`binance.vision`); accuracy and timeliness are not guaranteed.
- The app offers no trading, transfer, or asset operations of any kind and never touches user assets.
- "Binance / 币安" is a trademark of its owner; it is mentioned here only as a factual description of the data source.

## Repository layout

```
├── index.html / style.css / js/ / css/   Web client (static SPA, no build step)
├── tests/                                node --test unit tests
├── licenses/                             Third-party licenses (TradingView Lightweight Charts etc.)
├── icons/                                PWA icons (regenerate with node icons/gen-icons.js)
└── android/                              Capacitor Android project
    ├── android/                          Native project (Gradle)
    ├── scripts/                          Sync / build / verify / bootstrap scripts
    └── notices/                          Android-side open-source notices
```

## Web development

```powershell
# Open directly
index.html

# Or serve on the LAN (phone on the same network)
python -m http.server 8018 --directory .
# Unit tests
node --test "tests/*.test.mjs"
```

All data flows through Binance's public market endpoint (`binance.vision`, REST + WebSocket) — no proxy required, no API key. Hard constraint: **no ES modules**; double-clicking `index.html` (file://) must keep working.

## Building the Android APK

Building requires a local toolchain (JDK 21, Android SDK 36, Gradle 8.14.3, Capacitor 8.6.3). The toolchain lives in `.toolchain/` at the repo root (gitignored, not distributed) and can be relocated with the `BILAN_TOOLCHAIN` environment variable. `android/scripts/` contains bootstrap scripts (`download*.mjs` / `extract-sdk.mjs`) that fetch and SHA-1-verify toolchain packages from official sources.

```powershell
cd android
npm install
npm run sync              # copy web assets from the repo root into www/ and cap sync
npm run build -- --test   # Gradle build + JUnit (price-alert rule cases)
npm run verify            # check signature / package name / embedded assets, copy to android/dist/
```

Debug-signed output: `android/dist/Bilan-<version>-debug.apk`. Upgrades require the same package name and signature.

## License

This project's code is released under the [MIT License](LICENSE). Third-party components: TradingView Lightweight Charts (Apache 2.0, see `licenses/`), Capacitor (MIT), Android platform components (see `android/notices/`).

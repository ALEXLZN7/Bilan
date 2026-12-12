# 币澜 Bilan

[简体中文](README.md) | [English](README.en.md) | 日本語

モバイルファーストの暗号資産マーケットビューア（Android APK）。**非公式プロジェクトです。Binance（バイナンス）とは一切関係ありません**。相場データは Binance の公開データエンドポイント（binance.vision）から取得しています。閲覧専用で、取引機能は一切提供しません。

![License](https://img.shields.io/badge/license-MIT-green)

## 機能

- **リキッドガラスの外観**：ダークなガラス表示を標準で有効にし、ナビゲーション・時間足の選択・アラート保存ボタンに局所的な WebGL2 屈折効果を適用。設定で従来のダーク表示に戻せます。WebGL2 が利用できない場合は CSS 表示に切り替わります
- **マーケット**：ウォッチリスト / 現物全銘柄リスト、リアルタイム価格（WebSocket プッシュ）、24時間変動率・出来高、全 USDT ペア検索
- **Kライン**：11 種類の時間足（分足〜週足）；MA / EMA / BOLL / SAR / 平均価格ラインのオーバーレイ；VOL / MACD / RSI / KDJ / OBV / WR / StochRSI / ATR / CCI のサブペイン（ローカル計算）；期間別変動統計（当日〜1年）
- **データ**：ロング/ショート及びテイカー買いデータ（先物 API が利用不能な場合は現物基準の指標へ自動フォールバック）、ウォッチリストからの素早い切り替え
- **設定**：赤高緑安 / 緑高赤安の切り替え、ウォッチリスト管理、データソース説明、ワンタップリセット
- **価格アラート**：価格到達アラート（クロス検出で取りこぼしなし）、接近予告、クールダウン、サイレント時間帯、アラート履歴、通知タップで Kラインへ直行
- **PWA / APK**：Web ページとしても利用可能、パッケージ化すると独立した Android アプリに

## 免責事項

- 本プロジェクトは個人的な非公式マーケットビューアです。Binance Holdings Ltd. との提携・協力・許諾関係は一切ありません。
- 相場データは Binance の公開データエンドポイント（`binance.vision`）から取得しており、正確性・即時性は保証されません。
- 本アプリは取引・送金・その他いかなる資産操作機能も提供せず、ユーザーの資産に一切触れません。
- 「Binance / 币安」はその所有者の商標です。本プロジェクトではデータソースの事実的説明としてのみ言及しています。

## リポジトリ構成

```
├── index.html / style.css / js/ / css/   Web クライアント（静的 SPA、ビルド不要）
├── tests/                                node --test ユニットテスト
├── licenses/                             サードパーティライセンス（TradingView Lightweight Charts など）
├── icons/                                PWA アイコン（node icons/gen-icons.js で再生成）
└── android/                              Capacitor Android プロジェクト
    ├── android/                          ネイティブプロジェクト（Gradle）
    ├── scripts/                          同期 / ビルド / 検証 / ブートストラップスクリプト
    └── notices/                          Android 側オープンソースライセンス一覧
```

## Web 開発

```powershell
# 直接開く
index.html

# または LAN で配信（同じネットワーク上のスマートフォンから）
python -m http.server 8018 --directory .
# ユニットテスト
node --test "tests/*.test.mjs"
```

すべてのデータは Binance の公開マーケットエンドポイント（`binance.vision`、REST + WebSocket）経由です。プロキシ不要、API キー不要。厳守事項：**ES modules は使用禁止**。`index.html` をダブルクリック（file://）しても動作し続けること。

## Android APK のビルド

ビルドにはローカルツールチェーン（JDK 21、Android SDK 36、Gradle 8.14.3、Capacitor 8.6.3）が必要です。ツールチェーンはリポジトリ直下の `.toolchain/`（gitignore 対象、配布されない）に置き、環境変数 `BILAN_TOOLCHAIN` で別の場所を指定できます。`android/scripts/` にはツールチェーンのブートストラップスクリプト（`download*.mjs` / `extract-sdk.mjs`）があり、公式ソースから SHA-1 検証付きで取得します。

```powershell
cd android
npm install
npm run sync              # リポジトリ直下の Web アセットを www/ に同期し cap sync
npm run build -- --test   # Gradle ビルド + JUnit（価格アラートルールのケース）
npm run verify            # 署名 / パッケージ名 / 埋め込みアセットを検証し android/dist/ へコピー
```

デバッグ署名の出力：`android/dist/Bilan-<version>-debug.apk`。アップグレードには同一パッケージ名と同一署名が必要です。

## ライセンス

本プロジェクトのコードは [MIT License](LICENSE) で公開されています。サードパーティコンポーネント：TradingView Lightweight Charts（Apache 2.0、`licenses/` 参照）、Capacitor（MIT）、Android プラットフォームコンポーネント（`android/notices/` 参照）。

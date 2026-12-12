import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 默认从仓库根（android/scripts/ 上两级）取网页资产，可用 MARKET_BOARD_WEB_SOURCE 覆盖。
const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(scriptDir, '../..');
const source = resolve(process.env.MARKET_BOARD_WEB_SOURCE || repoRoot);
const output = fileURLToPath(new URL('../www/', import.meta.url));
const files = [
  'css/glass.css', 'js/glass.js', 'js/glass-renderer.js',
  'index.html', 'style.css', 'manifest.webmanifest',
  'lightweight-charts.standalone.production.js',
  'licenses/Lightweight-Charts-LICENSE.txt', 'licenses/Lightweight-Charts-NOTICE.txt',
  'icons/icon-192.png', 'icons/icon-512.png',
  'css/markets.css', 'css/kline.css', 'css/data.css', 'css/settings.css', 'css/alerts.css',
  'js/api.js', 'js/format.js', 'js/indicators.js', 'js/router.js', 'js/store.js',
  'js/alerts.js', 'js/alerts-ui.js', 'js/symsheet.js', 'js/views/markets.js', 'js/views/kline.js', 'js/views/data.js',
  'js/views/settings.js', 'js/app.js'
];

for (const file of files) {
  const destination = resolve(output, file);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(resolve(source, file), destination);
}

const androidNotices = new URL('../notices/Android-Open-Source.txt', import.meta.url);
await copyFile(androidNotices, resolve(output, 'licenses/Android-Open-Source.txt'));

const fixtures = fileURLToPath(new URL('../android/app/build/generated/alert-test-fixtures/', import.meta.url));
await mkdir(fixtures, { recursive: true });
await copyFile(resolve(source, 'tests/fixtures/alerts-rules.json'), resolve(fixtures, 'alerts-rules.json'));

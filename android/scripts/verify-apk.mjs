import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, copyFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const projectDir = resolve(scriptDir, '..');                 // android/
const repoRoot = resolve(projectDir, '..');
const cache = process.env.BILAN_TOOLCHAIN || resolve(repoRoot, '.toolchain');
const [jdk] = await readdir(join(cache, 'jdk'));
const java = join(cache, 'jdk', jdk, 'bin/java.exe');
const tools = join(cache, 'sdk/build-tools/36.0.0');
const release = process.argv.includes('--release');
const apk = join(projectDir, `android/app/build/outputs/apk/${release ? 'release' : 'debug'}/app-${release ? 'release' : 'debug'}.apk`);

const signature = execFileSync(java, ['-jar', join(tools, 'lib/apksigner.jar'), 'verify', '--verbose', apk], { encoding: 'utf8' });
console.log(signature.trim());
const badging = execFileSync(join(tools, 'aapt.exe'), ['dump', 'badging', basename(apk)], { cwd: dirname(apk), encoding: 'utf8' });
const version = badging.match(/^package: .*versionName='(\d+\.\d+(?:\.\d+)?)'/m)?.[1];
assert.ok(version, 'Expected a numeric APK version name');
const deviceApi = 37;
const minimum = Number(badging.match(/^sdkVersion:'(\d+)'/m)?.[1]);
assert.ok(minimum > 0 && minimum <= deviceApi);
assert.match(badging, /^package: name='local\.marketboard\.binance'/m);
assert.match(badging, /^uses-permission: name='android\.permission\.INTERNET'/m);
assert.match(badging, /^launchable-activity: name='local\.marketboard\.binance\.MainActivity'/m);
console.log(badging.split(/\r?\n/).filter((line) => /^(package:|sdkVersion:|targetSdkVersion:|app-label:|launchable-activity:)/.test(line)).join('\n'));

const asset = (path) => execFileSync('tar.exe', ['-xOf', apk, `assets/${path}`]);
const config = JSON.parse(asset('capacitor.config.json'));
assert.equal(config.server?.url, undefined);
const launcher = badging.match(/^launchable-activity: .* label='([^']+)'/m)?.[1];
const webTitle = asset('public/index.html').toString('utf8').match(/<title>([^<]+)<\/title>/)?.[1];
const webManifest = JSON.parse(asset('public/manifest.webmanifest'));
assert.equal(launcher, config.appName, 'Android launcher label');
assert.equal(webTitle, config.appName, 'Web title');
assert.equal(webManifest.name, config.appName, 'Web manifest name');
assert.equal(webManifest.short_name, config.appName, 'Web manifest short name');
async function verifyAssets(directory = '') {
  const root = join(projectDir, 'www', directory);
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const nested = [directory, entry.name].filter(Boolean).join('/');
    if (entry.isDirectory()) await verifyAssets(nested);
    else assert.deepEqual(asset(`public/${nested}`), await readFile(join(root, entry.name)), nested);
  }
}
await verifyAssets();
console.log('Verified packaged web files and embedded launch configuration.');

const destination = join(projectDir, 'dist');
await mkdir(destination, { recursive: true });
const output = join(destination, `Bilan-${version}-${release ? 'release' : 'debug'}.apk`);
await copyFile(apk, output);
console.log(output);

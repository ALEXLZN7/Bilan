import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// SDK 组件解压：zip 包需先用 download.mjs / download-ranges.mjs 下载到工具链目录。
const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(scriptDir, '../..');
const cache = process.env.BILAN_TOOLCHAIN || resolve(repoRoot, '.toolchain');
const packages = [
  ['platform-36.zip', '2c1a80dd4d9f7d0e6dd336ec603d9b5c55a6f576', 'platforms', 'android-36'],
  ['android-build-tools-35.zip', 'af059bb67cf7786f45ee0db85e2d24985df1b4b6', 'build-tools', '35.0.0'],
  ['build-tools-36.zip', 'f16ccffd34de8790dede813a6c7d8e2c11a27b50', 'build-tools', '36.0.0']
];

for (const [zip, expected, group, version] of packages) {
  const archive = join(cache, zip);
  const hash = createHash('sha1');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error(`Checksum mismatch: ${zip}`);
  const destination = join(cache, 'sdk', group, version);
  try {
    await access(join(destination, 'source.properties'));
    continue;
  } catch {
    // Extract into a separate directory before making it visible to Gradle.
  }
  const temp = join(cache, 'extract-' + version);
  await mkdir(temp, { recursive: true });
  execFileSync('tar.exe', ['-xf', archive, '-C', temp], { stdio: 'inherit' });
  const [root] = await readdir(temp);
  await mkdir(join(cache, 'sdk', group), { recursive: true });
  await rename(join(temp, root), destination);
  await rm(temp, { recursive: false, force: true }).catch(() => {});
  console.log('Installed SDK component', group, version);
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { basename, delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const projectDir = resolve(scriptDir, '..');                 // android/
const repoRoot = resolve(projectDir, '..');
const cache = process.env.BILAN_TOOLCHAIN || resolve(repoRoot, '.toolchain');
const output = join(projectDir, 'android/app/build');
const dependencies = join(cache, 'gradle-user/caches/modules-2/files-2.1');

async function cachedJar(group, name, version) {
  const directory = join(dependencies, group, name, version);
  const archive = (await readdir(directory, { recursive: true })).find(file => basename(file) === `${name}-${version}.jar`);
  assert.ok(archive, `${group}:${name}:${version} missing from Gradle cache`);
  return join(directory, archive);
}

const classpath = [
  join(output, 'intermediates/javac/debug/compileDebugJavaWithJavac/classes'),
  join(output, 'intermediates/javac/debugUnitTest/compileDebugUnitTestJavaWithJavac/classes'),
  join(output, 'generated/alert-test-fixtures'),
  await cachedJar('junit', 'junit', '4.13.2'),
  await cachedJar('org.hamcrest', 'hamcrest-core', '1.3'),
  await cachedJar('org.json', 'json', '20250517')
];
const java = join(process.env.JAVA_HOME, 'bin/java.exe');
// Gradle's Windows test-worker argument file misdecodes non-ASCII workspace paths,
// so the JUnit run happens outside Gradle with the same classpath.
const result = spawnSync(java, ['-cp', classpath.join(delimiter), 'org.junit.runner.JUnitCore',
  'local.marketboard.binance.PriceAlertRulesTest', 'com.getcapacitor.myapp.ExampleUnitTest'], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

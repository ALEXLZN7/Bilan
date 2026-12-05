import { spawnSync } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 仓库根 = android/scripts/ 的上两级。工具链默认在仓库根的 .toolchain/（gitignored，不随仓库分发），
// 可用环境变量 BILAN_TOOLCHAIN 指向任意位置（外部已有工具链目录时无需重新引导下载）。
const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const projectDir = resolve(scriptDir, '..');                 // android/
const repoRoot = resolve(projectDir, '..');                  // 仓库根（网页代码所在处）
const cache = process.env.BILAN_TOOLCHAIN || resolve(repoRoot, '.toolchain');
const [jdk] = await readdir(join(cache, 'jdk'));
const env = {
  ...process.env,
  JAVA_HOME: join(cache, 'jdk', jdk),
  ANDROID_HOME: join(cache, 'sdk'),
  ANDROID_USER_HOME: join(cache, 'android-user'),
  GRADLE_USER_HOME: join(cache, 'gradle-user')
};
for (const dir of [env.ANDROID_USER_HOME, env.GRADLE_USER_HOME]) await mkdir(dir, { recursive: true });
if (env.HTTPS_PROXY && !process.argv.includes('--direct')) {
  const proxy = new URL(env.HTTPS_PROXY);
  env.GRADLE_OPTS = [
    `-Dhttps.proxyHost=${proxy.hostname}`, `-Dhttps.proxyPort=${proxy.port}`,
    `-Dhttp.proxyHost=${proxy.hostname}`, `-Dhttp.proxyPort=${proxy.port}`
  ].join(' ');
}
const test = process.argv.includes('--test');
const release = process.argv.includes('--release');
const tasks = release
  ? ':app:assembleRelease'
  : (test ? ':app:compileDebugUnitTestJavaWithJavac :app:assembleDebug' : ':app:assembleDebug');
const gradle = join(cache, 'gradle', 'gradle-8.14.3', 'bin', 'gradle.bat');
const gradleProject = join(projectDir, 'android');
// windowsVerbatimArguments 让命令串原样传给 cmd（node 默认会把内层引号转义成 \" 导致 cmd 解析失败）；
// /s 配合整串引号由 cmd 自行剥壳。gradle.bat 与项目路径用引号包住，兼容含空格的克隆目录。
const { status, error } = spawnSync('cmd.exe', ['/d', '/s', '/c',
  `call "${gradle}" --no-daemon --max-workers=3 --console=plain -p "${gradleProject}" ${tasks}`], {
  cwd: projectDir, env, stdio: 'inherit', windowsVerbatimArguments: true
});
if (error) throw error;
process.exitCode = status ?? 1;
if (status === 0 && test) {
  const tests = spawnSync(process.execPath, [join(scriptDir, 'run-alert-rules-junit.mjs')], { env, stdio: 'inherit' });
  if (tests.error) throw tests.error;
  process.exitCode = tests.status ?? 1;
}

// 通过 Git Credential Manager 里已授权的 GitHub OAuth 令牌创建 Release 并上传 APK。
// 令牌只经内存传递，不打印、不落盘。用法：node gh-release.mjs <tag> <apk路径> <notes路径>
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [tag, apkPath, notesPath] = process.argv.slice(2);
const fill = execFileSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8'
});
const token = fill.split('\n').find(l => l.startsWith('password=')).slice(9);
if (!token) throw new Error('No GitHub token in credential store');

const owner = 'ALEXLZN7';
const repo = 'Bilan';
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'bilan-release-script',
};

const meta = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
if (!meta.ok) throw new Error(`Repo check failed: ${meta.status}`);
const notes = readFileSync(notesPath, 'utf8');

const created = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases`, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({ tag_name: tag, target_commitish: 'mobile-app', name: `Bilan ${tag}`, body: notes }),
});
if (!created.ok) throw new Error(`Release create failed: ${created.status} ${await created.text()}`);
const release = await created.json();
console.log('Release created:', release.html_url);

const apk = readFileSync(apkPath);
const upload = await fetch(
  `https://uploads.github.com/repos/${owner}/${repo}/releases/${release.id}/assets?name=${apkPath.split(/[\\/]/).pop()}`,
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': apk.length,
    },
    body: apk,
  }
);
if (!upload.ok) throw new Error(`Asset upload failed: ${upload.status} ${await upload.text()}`);
const asset = await upload.json();
console.log('Asset uploaded:', asset.name, asset.size, 'bytes');
console.log('Release URL:', release.html_url);

import { open, rename, rm } from 'node:fs/promises';

const [url, filename, totalText, sizeText = '1048576', workersText = '8'] = process.argv.slice(2);
const total = Number(totalText);
const chunk = Number(sizeText);
const workers = Number(workersText);
let next = 0;
let completed = 0;
const partial = filename + '.partial';
const handle = await open(partial, 'w');

async function getRange(start, end) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal: AbortSignal.timeout(20000)
      });
      const range = response.headers.get('content-range');
      if (response.status !== 206 || range !== `bytes ${start}-${end}/${total}`) {
        await response.body?.cancel();
        throw new Error(`Unexpected range ${response.status} ${range}`);
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length !== end - start + 1) throw new Error('Incomplete range');
      return buffer;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

async function download() {
  while (next < total) {
    const start = next;
    next += chunk;
    const end = Math.min(start + chunk, total) - 1;
    const buffer = await getRange(start, end);
    const { bytesWritten } = await handle.write(buffer, 0, buffer.length, start);
    if (bytesWritten !== buffer.length) throw new Error('Incomplete disk write');
    completed += bytesWritten;
    if (completed === total || completed % (chunk * 16) === 0) console.log(filename, completed, '/', total);
  }
}

const results = await Promise.allSettled(Array.from({ length: workers }, download));
await handle.close();
const rejected = results.find((result) => result.status === 'rejected');
if (rejected) {
  await rm(partial, { force: true });
  throw rejected.reason;
}
await rename(partial, filename);

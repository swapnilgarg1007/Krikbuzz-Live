// Runs after `vite build`: a compressed copy of every text file, so the server sends 130 KB
// instead of 470 KB to a new visitor and spends no CPU time on it (see server/src/http.ts).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

let before = 0,
  after = 0;
for (const f of readdirSync('dist', { recursive: true })) {
  if (!/\.(js|css|svg|webmanifest)$/.test(f)) continue;
  const raw = readFileSync(`dist/${f}`);
  if (raw.length < 1000) continue;
  const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
  writeFileSync(`dist/${f}.br`, br);
  writeFileSync(`dist/${f}.gz`, gzipSync(raw, { level: 9 }));
  before += raw.length;
  after += br.length;
}
console.log(`compressed: ${Math.round(before / 1000)} KB -> ${Math.round(after / 1000)} KB`);

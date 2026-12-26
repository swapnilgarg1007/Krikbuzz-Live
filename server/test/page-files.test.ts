import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageFiles, securityHeaders } from '../src/http.js';

const JS = 'export const x = 1; '.repeat(200);
let server: http.Server, dir: string;
/** The answer as it goes over the wire: fetch() would unpack it. */
const get = (p: string, coding?: string, method = 'GET') =>
  new Promise<{ status: number; h: http.IncomingHttpHeaders; body: Buffer }>((ok, no) => {
    http
      .request(
        { port: (server.address() as AddressInfo).port, path: p, method, headers: coding ? { 'accept-encoding': coding } : {} },
        (r) => {
          const parts: Buffer[] = [];
          r.on('data', (d) => parts.push(d));
          r.on('end', () => ok({ status: r.statusCode!, h: r.headers, body: Buffer.concat(parts) }));
        },
      )
      .on('error', no)
      .end();
  });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-dist-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  for (const [f, text] of [
    ['assets/app-1a2b.js', JS],
    ['sw.js', JS],
  ]) {
    const at = path.join(dir, f);
    fs.writeFileSync(at, text);
    fs.writeFileSync(`${at}.br`, brotliCompressSync(text));
    fs.writeFileSync(`${at}.gz`, gzipSync(text));
  }
  fs.writeFileSync(path.join(dir, 'assets/font.woff2'), 'font');
  const app = express();
  app.use(securityHeaders);
  app.use(pageFiles(dir));
  app.use((_q, r) => {
    r.type('html').send('page');
  });
  server = app.listen(0);
  await new Promise((r) => server.on('listening', r));
});
afterAll(() => {
  server.close();
  fs.rmSync(dir, { recursive: true });
});

describe('the files of the page', () => {
  it('go out compressed, as what they are, and unpack to the same file', async () => {
    const br = await get('/assets/app-1a2b.js', 'gzip, deflate, br, zstd'),
      gz = await get('/assets/app-1a2b.js', 'gzip');
    for (const r of [br, gz]) {
      expect(r.status).toBe(200);
      expect(r.h['content-type']).toMatch(/javascript/);
      expect(r.h.vary).toMatch(/accept-encoding/i);
      expect(r.body.length).toBeLessThan(JS.length / 10);
    }
    expect(br.h['content-encoding']).toBe('br');
    expect(brotliDecompressSync(br.body).toString()).toBe(JS);
    expect(gz.h['content-encoding']).toBe('gzip');
    expect(gunzipSync(gz.body).toString()).toBe(JS);
  });
  it('go out as they are to a browser that can not unpack them', async () => {
    for (const coding of [undefined, 'identity']) {
      const r = await get('/assets/app-1a2b.js', coding);
      expect(r.h['content-encoding']).toBeUndefined();
      expect(r.body.toString()).toBe(JS);
    }
  });
  it('are kept for good when their name changes with their content; the service worker never is', async () => {
    expect((await get('/assets/app-1a2b.js', 'br')).h['cache-control']).toContain('immutable');
    expect((await get('/assets/font.woff2')).h['cache-control']).toContain('immutable');
    for (const coding of [undefined, 'br']) expect((await get('/sw.js', coding)).h['cache-control']).toBe('no-cache');
  });
  it('an address without a file name gets the page, with its protection, and a missing file says that it is missing', async () => {
    const r = await get('/match/demo', 'br');
    expect(r.body.toString()).toBe('page');
    expect(r.h['content-encoding']).toBeUndefined();
    expect(r.h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect((await get('/assets/../../package.json', 'br')).status).toBe(404);
    for (const file of ['/assets/app-old1.js', '/nothing.js', '/favicon.ico', '/.well-known/ai-catalog.json', '/.env']) {
      const gone = await get(file, 'br');
      expect(gone.status, file).toBe(404);
      expect(gone.h['cache-control'], file).toBe('no-store'); // not the home page
    }
    expect((await get('/assets/app-1a2b.js', 'br', 'HEAD')).h['content-encoding']).toBe('br');
  });
});

import type { IncomingMessage } from 'node:http';
import fs from 'node:fs';
import { isIP, isIPv6 } from 'node:net';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { SlidingWindowLimiter } from './services/chat-limiter.js';
import { data } from './services/data-budget.js';

/**
 * The visitor's address, used as the key for rate limits.
 *
 * On Render every request passes through Cloudflare and then an internal proxy, so
 * Express's req.ip is that proxy: every fan would share one limit, and one person
 * guessing passwords would lock everybody out. Cloudflare puts the visitor's address in
 * CF-Connecting-IP and overwrites whatever the visitor sent, so there it can be trusted.
 * Anywhere else that header could be forged, so it is ignored.
 */
export const clientIp = (req: Request): string => visitor(req, req.ip);

/** The same for a WebSocket handshake, which doesn't pass through Express: the last hop named by the proxy in front of us. */
export const socketIp = (req: IncomingMessage): string =>
  visitor(
    req,
    String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .pop()!
      .trim() || req.socket.remoteAddress,
  );

function visitor(req: IncomingMessage, fallback: string | undefined): string {
  const cf = process.env.RENDER ? req.headers['cf-connecting-ip'] : undefined;
  const ip = typeof cf === 'string' && isIP(cf) ? cf : (fallback ?? 'unknown');
  // One home or phone gets a whole IPv6 /64 block, so that is what counts as one visitor.
  return isIPv6(ip) && !ip.startsWith('::ffff:') ? ipv6Block(ip) : ip;
}

function ipv6Block(ip: string) {
  const [head, tail = ''] = ip.split('::');
  const h = head.split(':').filter(Boolean),
    t = tail.split(':').filter(Boolean);
  const full = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return `${full
    .slice(0, 4)
    .map((x) => x.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/** Saying no costs data too, so an address that goes on asking is told this often a minute and then just cut off. */
const refusals = new SlidingWindowLimiter(60, 60_000);
/** What to do with a request from this address: serve it, say no, or say nothing. */
export const admit = (address: string): 'yes' | 'no' | 'cut' => (!data.wait(address) ? 'yes' : refusals.check(address) ? 'cut' : 'no');

/** Counts what each address is sent, and stops at its share (services/data-budget.ts). It has to come first. */
export const meter: RequestHandler = (req, res, next) => {
  // The host asks this itself, from inside, and restarts the server if it gets a no.
  if (req.path === '/api/health' && !req.headers['cf-connecting-ip']) return next();
  const address = clientIp(req),
    { socket } = req,
    answer = admit(address);
  if (answer === 'cut') {
    socket.destroy();
    return;
  }
  if (answer === 'no') {
    const wait = data.wait(address);
    res.setHeader('Retry-After', Math.ceil(wait / 1000));
    res.status(429).json({ error: 'Too much data for one address; please try again later', retryAfterMs: wait });
    return;
  }
  // One request at a time goes over a connection, so whatever is written until it is answered belongs to it.
  const before = socket.bytesWritten;
  res.on('close', () => data.spend(address, socket.bytesWritten - before));
  next();
};

/** Headers for every response: no framing, no type guessing, and scripts only from this site. */
export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  const host = /^[\w.-]+(:\d+)?$/.test(req.headers.host ?? '') ? req.headers.host : '';
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'", // React writes style attributes (bar heights)
      "img-src 'self' data:",
      "font-src 'self' data:",
      `connect-src 'self'${host ? ` ws://${host} wss://${host}` : ''}`, // older Safari doesn't count wss as 'self'
      "worker-src 'self'",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=(), payment=()');
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
}

const TYPES: Record<string, string> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  webmanifest: 'application/manifest+json',
};

/**
 * The page's own files. Traffic is limited on a free host (5 GB a month), so text files go
 * out in the compressed copy made at build time (client/compress.mjs), and files whose name
 * changes with their content are kept by the browser for good.
 */
export function pageFiles(dir: string): RequestHandler[] {
  const squeezed = new Set(
    fs
      .readdirSync(dir, { recursive: true })
      .map((f) => `/${String(f).replaceAll('\\', '/')}`)
      .filter((f) => /\.(br|gz)$/.test(f)),
  );
  return [
    (req, res, next) => {
      const type = TYPES[req.path.split('.').pop() ?? ''];
      if ((req.method !== 'GET' && req.method !== 'HEAD') || !type || !squeezed.has(`${req.path}.br`)) return next();
      res.vary('Accept-Encoding');
      const coding = req.acceptsEncodings('br') ? 'br' : req.acceptsEncodings('gzip') ? 'gzip' : null; // br first: it is the smaller one
      if (!coding) return next();
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Encoding', coding);
      req.url = `${req.path}.${coding === 'br' ? 'br' : 'gz'}`;
      next();
    },
    express.static(dir, {
      index: false,
      setHeaders: (res, file) =>
        res.setHeader(
          'Cache-Control',
          /[\\/]assets[\\/]/.test(file)
            ? 'public, max-age=31536000, immutable'
            : /[\\/]sw\.js/.test(file)
              ? 'no-cache'
              : 'public, max-age=3600',
        ),
    }),
    // A script of an older version, or a file there never was (/favicon.ico, /.well-known/...). Say so,
    // or the home page would be sent (and kept by the service worker) in its place.
    (req, res, next) => {
      if (!/^\/assets\/|^\/\.|\.\w+$/.test(req.path)) return next();
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).type('text').send('Not found');
    },
  ];
}

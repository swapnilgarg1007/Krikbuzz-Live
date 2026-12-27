import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';

/** The documents name addresses, files and settings. A renamed one must not leave them behind. */
const root = new URL('../../', import.meta.url);
const text = (f: string) => readFileSync(new URL(f, root), 'utf8');
const DOCS = [
  'README.md',
  'ARCHITECTURE.md',
  ...['AI', 'AI_USAGE', 'API', 'DEPLOY', 'FRONTEND', 'REQUIREMENTS', 'TESTING'].map((n) => `docs/${n}.md`),
];
/** How GitHub turns a heading into an address. */
const anchor = (h: string) =>
  h
    .toLowerCase()
    .replace(/`|\[|\]|\([^)]*\)$/g, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .replace(/ /g, '-');

describe('the documents', () => {
  it('openapi.yaml has every address of the API, and no other', () => {
    const inCode = [...text('server/src/routes.ts').matchAll(/^\s*api\.(get|post)\(\s*'([^']+)'/gm)]
      .map(([, m, p]) => `${m} /api${p.replace(/:(\w+)/g, '{$1}')}`)
      .filter((r) => !r.includes('purge')); // not in production
    let path = '';
    const inFile: string[] = [];
    for (const l of text('docs/openapi.yaml').split('\n')) {
      const p = /^  (\/api\S*):$/.exec(l),
        m = /^    (get|post):$/.exec(l);
      if (p) path = p[1];
      else if (m && path) inFile.push(`${m[1]} ${path}`);
    }
    expect(inFile.sort()).toEqual(inCode.sort());
  });
  it.each(DOCS)('every link in %s leads somewhere', (doc) => {
    const broken = [...text(doc).matchAll(/\]\((?!https?:)([^)\s]+)\)/g)]
      .map((m) => m[1])
      .filter((link) => {
        const [file, hash] = link.split('#'),
          at = new URL(file || doc.split('/').pop()!, new URL(doc, root));
        return (
          !existsSync(at) ||
          (hash &&
            !text(at.href.slice(root.href.length))
              .split('\n')
              .some((l) => /^#+ /.test(l) && anchor(l.replace(/^#+ /, '')) === hash))
        );
      });
    expect(broken).toEqual([]);
  });
  it('every file of the code that is named in them exists', () => {
    const missing = DOCS.flatMap((d) => [...text(d).matchAll(/`((?:server|client|checks|docs)\/[\w./-]+\.\w+)`/g)].map((m) => m[1])).filter(
      (f) => !existsSync(new URL(f, root)),
    );
    expect(missing).toEqual([]);
  });
  it('the documented admin password survives being written into .env', () => {
    const password = /`admin@krikbuzz\.dev` \| `([^`]+)`/.exec(text('README.md'))![1],
      env = text('.env.example').replace('ADMIN_PASSWORD=""', () => `ADMIN_PASSWORD="${password}"`);
    expect(parseEnv(env).ADMIN_PASSWORD).toBe(password);
  });
  it('every setting is explained', () => {
    const settings = [...text('.env.example').matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]);
    expect(settings.filter((s) => !text('docs/DEPLOY.md').includes(s))).toEqual([]);
  });
});

// Serves the built web client (apps/web/dist) with SPA fallback to index.html.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json; charset=utf-8',
};

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Public origin of the site, for canonical/OG URLs and the sitemap. SITE_URL wins;
 * otherwise it's derived from the request (Render and most hosts set
 * X-Forwarded-Proto). The host is sanitised so a forged header can't inject markup.
 */
export function siteOrigin(req: IncomingMessage): string {
  const fixed = process.env.SITE_URL?.replace(/\/+$/, '');
  if (fixed) return fixed;
  const fwd = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const proto = fwd === 'https' || fwd === 'http' ? fwd : 'http';
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost').split(',')[0].trim();
  return /^[A-Za-z0-9.-]+(:\d+)?$/.test(host) ? `${proto}://${host}` : 'http://localhost';
}

/** Client routes that should never show up in search results. */
const NOINDEX = /^\/(room|sandbox|design)(\/|$)/;

function robotsTxt(origin: string): string {
  return `User-agent: *\nAllow: /\nDisallow: /room/\nDisallow: /sandbox\nDisallow: /design\n\nSitemap: ${origin}/sitemap.xml\n`;
}

function sitemapXml(origin: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${origin}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>\n</urlset>\n`;
}

/** Returns a request handler, or null when `dir` doesn't exist. */
export function staticHandler(dir: string): ((req: IncomingMessage, res: ServerResponse) => boolean) | null {
  const root = path.resolve(dir);
  if (!existsSync(path.join(root, 'index.html'))) return null;
  const indexFile = path.join(root, 'index.html');
  let cached: string | null = null;
  const indexHtml = () => (cached ??= readFileSync(indexFile, 'utf8'));
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      return false;
    }
    if (pathname.includes('\0')) return false;
    if (pathname === '/robots.txt' || pathname === '/sitemap.xml') {
      const body = pathname === '/robots.txt' ? robotsTxt(siteOrigin(req)) : sitemapXml(siteOrigin(req));
      res.writeHead(200, {
        'Content-Type': pathname === '/robots.txt' ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    }
    let file = path.resolve(root, '.' + pathname);
    if (file !== root && !file.startsWith(root + path.sep)) return false; // traversal
    let fallback = false;
    if (!isFile(file)) {
      // Missing asset-like paths 404; everything else is a client route.
      if (path.extname(pathname)) return false;
      file = path.join(root, 'index.html');
      fallback = true;
    }
    const ext = path.extname(file).toLowerCase();
    if (file === indexFile) {
      // The HTML shell: fill in absolute URLs for canonical / social preview tags.
      const html = indexHtml().replaceAll('__SITE_URL__', siteOrigin(req));
      const headers: Record<string, string> = {
        'Content-Type': MIME['.html'],
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      };
      if (NOINDEX.test(pathname)) headers['X-Robots-Tag'] = 'noindex';
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : html);
      return true;
    }
    const immutable = !fallback && pathname.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
    return true;
  };
}

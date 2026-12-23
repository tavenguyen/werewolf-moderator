import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createServerApp, type ServerAppInstance } from '../index';

describe('ServerApp - Healthcheck & Static Serving', () => {
  let tempRoot = '';
  let distDir = '';
  let app: ServerAppInstance | null = null;
  let port = 0;

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(process.cwd(), '.tmp-static-test-'));
    distDir = path.join(tempRoot, 'dist');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(distDir, 'media'), { recursive: true });

    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>SPA</body></html>', 'utf8');
    fs.writeFileSync(path.join(distDir, 'assets', 'app.js'), 'console.log("ok");', 'utf8');
    fs.writeFileSync(path.join(distDir, 'media', 'voice.dat'), 'WMEDIA01test', 'utf8');
    fs.writeFileSync(path.join(tempRoot, 'secret.txt'), 'TOP_SECRET', 'utf8');

    app = createServerApp({ distDir });
    port = await app.start(0);
  });

  afterEach(async () => {
    if (app) {
      await app.stop();
      app = null;
    }
    if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
      tempRoot = '';
    }
  });

  it('trả về 200 OK cho /health', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { status: string; service: string };
    expect(data.status).toBe('ok');
    expect(data.service).toBe('werewolf-moderator-backend');
  });

  it('phục vụ index.html và SPA fallback đúng chuẩn', async () => {
    const rootRes = await fetch(`http://127.0.0.1:${port}/`);
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toContain('SPA');

    const spaRes = await fetch(`http://127.0.0.1:${port}/room/ABCD`);
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain('SPA');
  });

  it('gắn header bảo mật cho /media/* và cache dài hạn cho /assets/*', async () => {
    const mediaRes = await fetch(`http://127.0.0.1:${port}/media/voice.dat`);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers.get('content-type')).toBe('application/octet-stream');
    expect(mediaRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(mediaRes.headers.get('cache-control')).toBe('public, max-age=604800, immutable');

    const assetRes = await fetch(`http://127.0.0.1:${port}/assets/app.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('trả về 404 khi thiếu file trong /assets/ hoặc /media/', async () => {
    const missingAsset = await fetch(`http://127.0.0.1:${port}/assets/missing.js`);
    expect(missingAsset.status).toBe(404);

    const missingMedia = await fetch(`http://127.0.0.1:${port}/media/missing.dat`);
    expect(missingMedia.status).toBe(404);
  });

  it('chặn path traversal ra ngoài dist/', async () => {
    const rawResponse = await new Promise<string>((resolve, reject) => {
      const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
        socket.write('GET /%2e%2e/secret.txt HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
      });
      let data = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        data += chunk;
      });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });

    expect(rawResponse).toContain('403 Forbidden');
    expect(rawResponse).not.toContain('TOP_SECRET');
  });
});

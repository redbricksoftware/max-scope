import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalStorageProvider } from '@main/local-storage';
import { handleMediaRequest } from '@main/media-protocol';

describe('handleMediaRequest', () => {
  let workspaceDir: string;
  let storage: LocalStorageProvider;
  let mediaDir: string;

  beforeEach(async () => {
    workspaceDir = await mkdtemp(join(tmpdir(), 'max-scope-media-test-'));
    storage = new LocalStorageProvider(workspaceDir);
    const info = await storage.setWorkspaceFolder(workspaceDir);
    mediaDir = info.mediaDir;
  });

  afterEach(async () => {
    await rm(workspaceDir, { recursive: true, force: true });
  });

  it('serves an existing .jpg with 200, image/jpeg, and exact bytes', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    await writeFile(join(mediaDir, 'sample.jpg'), bytes);

    const request = new Request('maxscope-media://file/sample.jpg');
    const response = await handleMediaRequest(request, (name) => storage.resolveMediaPath(name));

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/jpeg');
    expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    expect(response.headers.get('Content-Length')).toBe(String(bytes.byteLength));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it('maps common image and video MIME types accurately', async () => {
    const cases: Array<[string, string]> = [
      ['a.png', 'image/png'],
      ['b.webp', 'image/webp'],
      ['c.jpeg', 'image/jpeg'],
      ['d.webm', 'video/webm'],
      ['e.mp4', 'video/mp4'],
      ['f.mov', 'video/quicktime']
    ];

    for (const [name, expectedMime] of cases) {
      await writeFile(join(mediaDir, name), Buffer.from('ok'));
      const res = await handleMediaRequest(new Request(`maxscope-media://file/${name}`), (n) =>
        storage.resolveMediaPath(n)
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe(expectedMime);
    }
  });

  it('handles encoded spaces in valid filenames', async () => {
    const content = Buffer.from('hello image');
    await writeFile(join(mediaDir, 'my photo.jpg'), content);

    const res = await handleMediaRequest(
      new Request('maxscope-media://file/my%20photo.jpg'),
      (n) => storage.resolveMediaPath(n)
    );
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(content);
  });

  it('rejects path traversal attempts with 403 and never reads outside mediaDir', async () => {
    await writeFile(join(workspaceDir, 'config.json'), JSON.stringify({ secret: 'nope' }));
    await writeFile(join(workspaceDir, 'secret.txt'), 'top-secret');

    const requestTraversalUrls = [
      'maxscope-media://file/%2e%2e%2fsecret.txt',
      'maxscope-media://file/..%5cconfig.json',
      'maxscope-media://file/subdir/nested.jpg',
      'maxscope-media://file/bad%00name.jpg',
      'maxscope-media://other/sample.jpg'
    ];

    for (const url of requestTraversalUrls) {
      const res = await handleMediaRequest(new Request(url), (n) => storage.resolveMediaPath(n));
      expect(res.status, `Expected 403 for ${url}`).toBe(403);
      const body = await res.text();
      expect(body).not.toContain('top-secret');
      expect(body).not.toContain('nope');
    }

    // Raw un-normalized traversal URLs (before WHATWG URL dot-segment collapsing) return 403.
    const rawTraversalUrls = [
      'maxscope-media://file/../../config.json',
      'maxscope-media://file/../config.json',
      'maxscope-media://file/%2e%2e/secret.txt'
    ];
    for (const url of rawTraversalUrls) {
      const rawReq = { url, method: 'GET', headers: new Headers() } as Request;
      const res = await handleMediaRequest(rawReq, (n) => storage.resolveMediaPath(n));
      expect(res.status, `Expected 403 for raw ${url}`).toBe(403);
      const body = await res.text();
      expect(body).not.toContain('nope');
      expect(body).not.toContain('top-secret');
    }

    // When WHATWG Request collapses dot-segments before the handler runs, it still never escapes mediaDir.
    for (const url of [
      'maxscope-media://file/../../config.json',
      'maxscope-media://file/%2e%2e/secret.txt'
    ]) {
      const normalizedRes = await handleMediaRequest(new Request(url), (n) =>
        storage.resolveMediaPath(n)
      );
      expect([403, 404]).toContain(normalizedRes.status);
      const body = await normalizedRes.text();
      expect(body).not.toContain('nope');
      expect(body).not.toContain('top-secret');
    }
  });

  it('returns 400 for malformed URI encoding', async () => {
    const res = await handleMediaRequest(new Request('maxscope-media://file/%E0%A4%A'), (n) =>
      storage.resolveMediaPath(n)
    );
    expect(res.status).toBe(400);
  });

  it('returns 404 when the requested media file does not exist', async () => {
    const res = await handleMediaRequest(new Request('maxscope-media://file/missing.jpg'), (n) =>
      storage.resolveMediaPath(n)
    );
    expect(res.status).toBe(404);
  });

  it('supports Range requests on .webm videos with 206 Partial Content', async () => {
    const content = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
    await writeFile(join(mediaDir, 'clip.webm'), content);

    const request = new Request('maxscope-media://file/clip.webm', {
      headers: { Range: 'bytes=0-9' }
    });
    const response = await handleMediaRequest(request, (n) => storage.resolveMediaPath(n));

    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Type')).toBe('video/webm');
    expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    expect(response.headers.get('Content-Range')).toBe(`bytes 0-9/${content.byteLength}`);
    expect(response.headers.get('Content-Length')).toBe('10');
    expect(Buffer.from(await response.arrayBuffer()).toString('utf8')).toBe('0123456789');
  });

  it('supports open-ended and suffix Range requests', async () => {
    const content = Buffer.from('0123456789abcdef');
    await writeFile(join(mediaDir, 'clip2.webm'), content);

    const openEnded = await handleMediaRequest(
      new Request('maxscope-media://file/clip2.webm', { headers: { Range: 'bytes=10-' } }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(openEnded.status).toBe(206);
    expect(openEnded.headers.get('Content-Range')).toBe('bytes 10-15/16');
    expect(Buffer.from(await openEnded.arrayBuffer()).toString('utf8')).toBe('abcdef');

    const suffix = await handleMediaRequest(
      new Request('maxscope-media://file/clip2.webm', { headers: { Range: 'bytes=-4' } }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('Content-Range')).toBe('bytes 12-15/16');
    expect(Buffer.from(await suffix.arrayBuffer()).toString('utf8')).toBe('cdef');
  });

  it('returns 416 for unsatisfiable Range requests', async () => {
    const content = Buffer.from('0123456789');
    await writeFile(join(mediaDir, 'short.webm'), content);

    const outOfBounds = await handleMediaRequest(
      new Request('maxscope-media://file/short.webm', { headers: { Range: 'bytes=50-60' } }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(outOfBounds.status).toBe(416);
    expect(outOfBounds.headers.get('Content-Range')).toBe('bytes */10');

    const inverted = await handleMediaRequest(
      new Request('maxscope-media://file/short.webm', { headers: { Range: 'bytes=8-3' } }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(inverted.status).toBe(416);
    expect(inverted.headers.get('Content-Range')).toBe('bytes */10');
  });

  it('rejects symlinks escaping mediaDir, directories, disallowed methods, and supports HEAD', async () => {
    const outsideFile = join(workspaceDir, 'outside.txt');
    await writeFile(outsideFile, 'outside-secret');
    await symlink(outsideFile, join(mediaDir, 'escape.jpg'));

    const symlinkRes = await handleMediaRequest(
      new Request('maxscope-media://file/escape.jpg'),
      (n) => storage.resolveMediaPath(n)
    );
    expect(symlinkRes.status).toBe(403);
    expect(await symlinkRes.text()).not.toContain('outside-secret');

    await mkdir(join(mediaDir, 'folder.jpg'));
    const dirRes = await handleMediaRequest(
      new Request('maxscope-media://file/folder.jpg'),
      (n) => storage.resolveMediaPath(n)
    );
    expect(dirRes.status).toBe(403);

    const postRes = await handleMediaRequest(
      new Request('maxscope-media://file/sample.jpg', { method: 'POST' }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(postRes.status).toBe(405);

    const malformedRes = await handleMediaRequest(
      { url: 'http://example.com/bad', method: 'GET', headers: new Headers() } as Request,
      (n) => storage.resolveMediaPath(n)
    );
    expect(malformedRes.status).toBe(400);

    const missingNameRes = await handleMediaRequest(
      { url: 'maxscope-media://file/', method: 'GET', headers: new Headers() } as Request,
      (n) => storage.resolveMediaPath(n)
    );
    expect(missingNameRes.status).toBe(400);

    const content = Buffer.from('head-test-bytes!');
    await writeFile(join(mediaDir, 'head.webm'), content);
    const headFull = await handleMediaRequest(
      new Request('maxscope-media://file/head.webm', { method: 'HEAD' }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(headFull.status).toBe(200);
    expect(headFull.headers.get('Content-Length')).toBe(String(content.byteLength));
    expect((await headFull.arrayBuffer()).byteLength).toBe(0);

    const headRange = await handleMediaRequest(
      new Request('maxscope-media://file/head.webm', {
        method: 'HEAD',
        headers: { Range: 'bytes=0-3' }
      }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(headRange.status).toBe(206);
    expect(headRange.headers.get('Content-Length')).toBe('4');
    expect((await headRange.arrayBuffer()).byteLength).toBe(0);
  });
});

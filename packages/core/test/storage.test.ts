import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { _resetConfigCache } from '../src/env.js';
import {
  contentTypeForKey,
  deleteObject,
  diskPathForKey,
  getObjectBytes,
  isSafeInlineType,
  objectResponse,
  parseByteRange,
  putObject,
  storageDriver,
} from '../src/storage.js';

describe('disk storage', () => {
  let dir: string;
  const saved = { ...process.env };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'comms-storage-'));
    for (const k of ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET']) {
      delete process.env[k];
    }
    process.env.STORAGE_DIR = dir;
    _resetConfigCache();
  });

  afterAll(async () => {
    process.env = saved;
    _resetConfigCache();
    await rm(dir, { recursive: true, force: true });
  });

  it('is chosen when STORAGE_DIR is set and S3 is not', () => {
    expect(storageDriver()).toBe('disk');
  });

  it('round-trips bytes and deletes them', async () => {
    const key = 'attachments/msg_1/att_1.png';
    await putObject(key, Buffer.from('hello'), 'image/png');
    expect(await readFile(path.join(dir, key), 'utf8')).toBe('hello');
    expect(Buffer.from(await getObjectBytes(key)).toString()).toBe('hello');
    await deleteObject(key);
    await expect(getObjectBytes(key)).rejects.toThrow();
  });

  it('refuses keys that escape the folder', () => {
    for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'a//b', './a', 'a/./b', '']) {
      expect(() => diskPathForKey(bad, dir)).toThrow(/unsafe/);
    }
    expect(diskPathForKey('attachments/m/a.jpg', dir)).toBe(path.join(dir, 'attachments/m/a.jpg'));
  });

  it('serves the whole file and byte ranges', async () => {
    const key = 'attachments/msg_2/att_2.mp4';
    await putObject(key, Buffer.from('0123456789'));

    const whole = await objectResponse(key);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('content-length')).toBe('10');
    expect(await whole.text()).toBe('0123456789');

    const part = await objectResponse(key, { range: 'bytes=2-5' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await part.text()).toBe('2345');

    const bad = await objectResponse(key, { range: 'bytes=50-' });
    expect(bad.status).toBe(416);

    expect((await objectResponse('attachments/nope/x.png')).status).toBe(404);
  });

  it('downloads anything a browser could run instead of showing it', async () => {
    const key = 'attachments/msg_3/att_3.bin';
    await putObject(key, Buffer.from('<script>alert(1)</script>'));
    const res = await objectResponse(key, { contentType: 'text/html', fileName: 'x.html' });
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('storage helpers', () => {
  it('parses ranges', () => {
    expect(parseByteRange(null, 10)).toBeNull();
    expect(parseByteRange('bytes=0-', 10)).toEqual({ start: 0, end: 9 });
    expect(parseByteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseByteRange('bytes=5-100', 10)).toEqual({ start: 5, end: 9 });
    expect(parseByteRange('bytes=9-2', 10)).toBe('invalid');
    expect(parseByteRange('bytes=0-1,4-5', 10)).toBeNull();
  });

  it('knows which types are safe inline', () => {
    expect(isSafeInlineType('image/jpeg')).toBe(true);
    expect(isSafeInlineType('video/quicktime')).toBe(true);
    expect(isSafeInlineType('image/svg+xml')).toBe(false);
    expect(isSafeInlineType('text/html')).toBe(false);
    expect(isSafeInlineType('application/pdf')).toBe(false);
  });

  it('takes the type from the sniffed extension', () => {
    expect(contentTypeForKey('a/b.heic', 'text/html')).toBe('image/heic');
    expect(contentTypeForKey('a/b.bin', 'image/png')).toBe('image/png');
    expect(contentTypeForKey('a/b.bin')).toBe('application/octet-stream');
  });
});

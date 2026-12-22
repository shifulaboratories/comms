import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { outlineIcon, zip } from '../src/server/chat/teams-package';

describe('Teams app package', () => {
  it('is a zip other tools can open', () => {
    const dir = mkdtempSync(join(tmpdir(), 'comms-zip-'));
    const file = join(dir, 'app.zip');
    const png = outlineIcon();
    writeFileSync(
      file,
      zip([
        { name: 'manifest.json', data: Buffer.from('{"a":1}') },
        { name: 'outline.png', data: png },
      ]),
    );
    execFileSync('python3', ['-m', 'zipfile', '-t', file]);
    execFileSync('python3', ['-m', 'zipfile', '-e', file, dir]);
    expect(readFileSync(join(dir, 'manifest.json'), 'utf8')).toBe('{"a":1}');
    expect(readFileSync(join(dir, 'outline.png')).equals(png)).toBe(true);
    // IHDR: 32 by 32.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([32, 32]);
  });
});

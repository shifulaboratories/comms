import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLocalBlueBubbles, readLocalBlueBubbles } from '../src/server/local-bluebubbles';

describe('local BlueBubbles file', () => {
  it('reads the url and password the Mac app wrote', () => {
    expect(
      parseLocalBlueBubbles('{"serverUrl":"http://localhost:1234/","password":" hunter2 "}'),
    ).toEqual({ serverUrl: 'http://localhost:1234', password: 'hunter2' });
  });

  it('ignores anything incomplete or malformed', () => {
    expect(parseLocalBlueBubbles('not json')).toBeNull();
    expect(parseLocalBlueBubbles('null')).toBeNull();
    expect(parseLocalBlueBubbles('{"serverUrl":"http://localhost:1234"}')).toBeNull();
    expect(parseLocalBlueBubbles('{"serverUrl":"localhost:1234","password":"x"}')).toBeNull();
    expect(
      parseLocalBlueBubbles('{"serverUrl":"http://localhost:1234","password":"  "}'),
    ).toBeNull();
  });

  it('is a no-op outside the Mac app or when the file is missing', () => {
    expect(readLocalBlueBubbles(undefined)).toBeNull();
    expect(readLocalBlueBubbles('/nonexistent/comms/bluebubbles.json')).toBeNull();
  });

  it('reads from disk', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'comms-bb-'));
    const file = path.join(dir, 'bluebubbles.json');
    writeFileSync(file, JSON.stringify({ serverUrl: 'http://127.0.0.1:1234', password: 'pw' }));
    expect(readLocalBlueBubbles(file)).toEqual({
      serverUrl: 'http://127.0.0.1:1234',
      password: 'pw',
    });
  });
});

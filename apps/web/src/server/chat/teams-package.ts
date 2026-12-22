import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { teamsManifest } from '@comms/plugins';

/**
 * The .zip an admin uploads to Teams: a manifest naming their own bot, plus
 * two icons. Built here because it differs per customer and has to be exactly
 * three files at the top level.
 */

/** A .zip of small files, stored without compression. */
export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const fileName = Buffer.from(name);
    // version, flags, method (stored), time, date (1 Jan 1980), crc, sizes, name, extra
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(fileName.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), common, fileName, data]);
    // comment, disk, attributes, then where the local entry starts
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00'), common, tail, fileName]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Teams wants a 32×32 white-on-transparent outline: a speech bubble. */
export function outlineIcon(): Buffer {
  const size = 32;
  const inside = (x: number, y: number, inset: number) => {
    const [l, t, r, b, radius] = [3 + inset, 5 + inset, 29 - inset, 23 - inset, 6 - inset];
    const dx = Math.max(l + radius - x, x - (r - radius), 0);
    const dy = Math.max(t + radius - y, y - (b - radius), 0);
    return dx * dx + dy * dy <= radius * radius;
  };
  const rows: Buffer[] = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4, 255);
    row[0] = 0;
    for (let x = 0; x < size; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      const bubble = inside(px, py, 0) && !inside(px, py, 2.5);
      const tail = py >= 22 && py < 29 && px >= 9 && px < 9 + (29 - py);
      row[1 + x * 4 + 3] = bubble || tail ? 255 : 0;
    }
    rows.push(row);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function teamsPackage(appId: string): Promise<Buffer> {
  // The web app starts from apps/web or, in some setups, the repo root.
  const icon = 'public/icons/icon-192.png';
  const color = await readFile(path.resolve(icon)).catch(() =>
    readFile(path.resolve('apps/web', icon)),
  );
  return zip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(teamsManifest(appId), null, 2)) },
    { name: 'color.png', data: color },
    { name: 'outline.png', data: outlineIcon() },
  ]);
}

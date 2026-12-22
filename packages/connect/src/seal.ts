import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

/**
 * Sealing: the relay queues customers' texts and OAuth tokens for an instance
 * that may be asleep, so what it stores is encrypted to that instance. X25519
 * with a fresh key per message, HKDF-SHA256, AES-256-GCM. The event id is
 * authenticated, so a stored blob can't be replayed under another id.
 */
const INFO = 'comms-connect/1';

export interface InstanceKeys {
  publicKey: string;
  privateKey: string;
}

export function generateInstanceKeys(): InstanceKeys {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  };
}

function readPublic(b64: string) {
  const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'x25519') throw new Error('not an X25519 public key');
  return key;
}

export function isInstancePublicKey(b64: unknown): b64 is string {
  if (typeof b64 !== 'string' || b64.length > 200) return false;
  try {
    readPublic(b64);
    return true;
  } catch {
    return false;
  }
}

function deriveKey(shared: Buffer, ephemeral: Buffer, recipient: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', shared, Buffer.concat([ephemeral, recipient]), INFO, 32));
}

export function seal(publicKey: string, id: string, plaintext: string): string {
  const eph = generateKeyPairSync('x25519');
  const epk = eph.publicKey.export({ type: 'spki', format: 'der' });
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: readPublic(publicKey) });
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    'aes-256-gcm',
    deriveKey(shared, epk, Buffer.from(publicKey, 'base64')),
    iv,
  );
  cipher.setAAD(Buffer.from(id));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [epk, iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

export function open(keys: InstanceKeys, id: string, sealed: string): string {
  const parts = sealed.split('.').map((p) => Buffer.from(p, 'base64'));
  if (parts.length !== 4) throw new Error('malformed sealed event');
  const [epk, iv, tag, body] = parts as [Buffer, Buffer, Buffer, Buffer];
  const shared = diffieHellman({
    privateKey: createPrivateKey({
      key: Buffer.from(keys.privateKey, 'base64'),
      format: 'der',
      type: 'pkcs8',
    }),
    publicKey: readPublic(epk.toString('base64')),
  });
  const decipher = createDecipheriv(
    'aes-256-gcm',
    deriveKey(shared, epk, Buffer.from(keys.publicKey, 'base64')),
    iv,
    { authTagLength: 16 },
  );
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

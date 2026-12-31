// Web Push encryption (RFC 8291) and sender identity (RFC 8292), using Node's own crypto.
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign, type webcrypto } from 'node:crypto';

type JsonWebKey = webcrypto.JsonWebKey;

const b64 = (value: Buffer | string) => Buffer.from(value).toString('base64url');
const raw = (value: string) => Buffer.from(value, 'base64url');
const derive = (key: Buffer, salt: Buffer, info: string | Buffer, length: number) => Buffer.from(hkdfSync('sha256', key, salt, info, length));

/** `salt` and `privateKey` are only passed by the test. */
export function encrypt(payload: Buffer, p256dh: string, auth: string, salt: Buffer = randomBytes(16), privateKey?: Buffer): Buffer {
  const ecdh = createECDH('prime256v1');
  if (privateKey) ecdh.setPrivateKey(privateKey);
  else ecdh.generateKeys();
  const mine = ecdh.getPublicKey();
  const theirs = raw(p256dh);
  const ikm = derive(ecdh.computeSecret(theirs), raw(auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const cipher = createCipheriv('aes-128-gcm', derive(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), derive(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header);
  header.writeUInt32BE(4096, 16);
  header[20] = mine.length;
  return Buffer.concat([header, mine, body]);
}

export const publicKeyOf = (jwk: JsonWebKey) => b64(Buffer.concat([Buffer.from([4]), raw(jwk.x!), raw(jwk.y!)]));

export function authorization(jwk: JsonWebKey, endpoint: string, subject: string, now: Date): string {
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: subject };
  const data = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify(claims))}`;
  const signature = sign('sha256', Buffer.from(data), { key: createPrivateKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64(signature)}, k=${publicKeyOf(jwk)}`;
}

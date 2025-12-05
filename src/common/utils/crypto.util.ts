import * as crypto from 'crypto';

export function getKey(): Buffer {
  const k = process.env.APP_ENC_KEY;
  if (!k || k.length < 64) throw new Error('APP_ENC_KEY must be 64+ hex chars');
  return Buffer.from(k, 'hex');
}

export function encryptJson(obj: any) {
  const iv = crypto.randomBytes(12);
  const key = getKey();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    cipher: enc.toString('base64'),
  };
}

export function decryptJson(enc: { iv: string; tag: string; cipher: string }) {
  const iv = Buffer.from(enc.iv, 'base64');
  const tag = Buffer.from(enc.tag, 'base64');
  const key = getKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(Buffer.from(enc.cipher, 'base64')), decipher.final()]);
  return JSON.parse(dec.toString('utf8'));
}

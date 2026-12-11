import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@cdr/config';
import { DependencyUnavailableError } from '@cdr/shared';
import {
  argon2,
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

import { API_ENV } from '../../../shared/tokens';
import type { ManagedIdentityCrypto } from '../domain/ports/managed-identity.port';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PASSWORD_VERSION = 'argon2id-v1';
const PASSWORD_BYTES = 32;

function toBase32(bytes: Buffer): string {
  let result = '';
  let pending = 0;
  let bits = 0;
  for (const byte of bytes) {
    pending = (pending << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32.charAt((pending >>> bits) & 31);
    }
  }
  return result;
}

function passwordKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        parallelism: 1,
        tagLength: PASSWORD_BYTES,
        memory: 19 * 1024,
        passes: 2,
      },
      (error, result) => {
        if (error) reject(new DependencyUnavailableError('identity-password', error));
        else resolve(result);
      },
    );
  });
}

/** RFC 6238 TOTP parameters supported by common authenticator apps. */
function totpForStep(secret: Buffer, step: number): Buffer {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', secret).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const truncated = digest.readUInt32BE(offset) & 0x7fff_ffff;
  return Buffer.from(String(truncated % 1_000_000).padStart(6, '0'));
}

@Injectable()
export class ManagedIdentityCryptoAdapter implements ManagedIdentityCrypto {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  generateEnrollment(id: string) {
    const code = randomBytes(32).toString('base64url');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([cipher.update(randomBytes(20)), cipher.final()]);
    return {
      code,
      hash: this.hashEnrollment(code),
      totpCiphertext: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url'),
    };
  }

  hashEnrollment(code: string): string {
    return createHash('sha256').update(code).digest('hex');
  }

  authenticatorKey(id: string, ciphertext: string): string {
    return toBase32(this.decrypt(id, ciphertext));
  }

  verifyTotp(id: string, ciphertext: string, code: string, at: Date): number | null {
    if (!/^\d{6}$/u.test(code)) return null;
    const secret = this.decrypt(id, ciphertext);
    const supplied = Buffer.from(code);
    const step = Math.floor(at.getTime() / 30_000);
    // One interval of clock skew in either direction. Persistence rejects replay.
    for (const candidate of [step, step - 1, step + 1]) {
      if (candidate >= 0 && timingSafeEqual(supplied, totpForStep(secret, candidate)))
        return candidate;
    }
    return null;
  }

  async hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await passwordKey(password, salt);
    return [PASSWORD_VERSION, salt.toString('base64url'), key.toString('base64url')].join('$');
  }

  async verifyPassword(password: string, digest: string | null): Promise<boolean> {
    const [version, encodedSalt = '', encodedKey = ''] = digest?.split('$') ?? [];
    const salt = Buffer.from(encodedSalt, 'base64url');
    const expected = Buffer.from(encodedKey, 'base64url');
    const valid =
      version === PASSWORD_VERSION && salt.length === 16 && expected.length === PASSWORD_BYTES;
    const result = await passwordKey(password, valid ? salt : Buffer.alloc(16));
    const matches = timingSafeEqual(result, valid ? expected : Buffer.alloc(PASSWORD_BYTES));
    return valid && matches;
  }

  private decrypt(id: string, ciphertext: string): Buffer {
    const raw = Buffer.from(ciphertext, 'base64url');
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
    } catch (error) {
      throw new DependencyUnavailableError('identity-authenticator', error);
    }
  }

  private encryptionKey(): Buffer {
    if (!this.env.AUTH_TOTP_ENCRYPTION_KEY) {
      throw new DependencyUnavailableError('identity-authenticator');
    }
    return Buffer.from(this.env.AUTH_TOTP_ENCRYPTION_KEY, 'hex');
  }
}

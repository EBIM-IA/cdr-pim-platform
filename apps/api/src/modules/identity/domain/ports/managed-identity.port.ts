import type { BusinessRole } from '../entities/role';

export interface ManagedUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: BusinessRole;
  readonly active: boolean;
  readonly enrolled: boolean;
}

export interface ManagedAccount extends ManagedUser {
  readonly passwordDigest: string | null;
  readonly totpCiphertext: string;
  readonly sessionVersion: number;
}

export interface Enrollment {
  readonly hash: string;
  readonly expiresAt: Date;
  readonly totpCiphertext: string;
}

export interface ManagedIdentityRepository {
  list(): Promise<ManagedUser[]>;
  create(
    user: Omit<ManagedUser, 'active' | 'enrolled'>,
    enrollment: Enrollment,
    actorId: string | null,
  ): Promise<ManagedUser>;
  setActive(id: string, active: boolean, actorId: string): Promise<ManagedUser>;
  reset(id: string, enrollment: Enrollment, actorId: string | null): Promise<ManagedUser>;
  findAccount(email: string): Promise<ManagedAccount | null>;
  findEnrollment(email: string, hash: string, at: Date): Promise<ManagedAccount | null>;
  enroll(
    id: string,
    hash: string,
    at: Date,
    passwordDigest: string,
    totpStep: number,
  ): Promise<boolean>;
  consumeTotp(id: string, sessionVersion: number, step: number): Promise<boolean>;
  activeSession(id: string, sessionVersion: number): Promise<ManagedUser | null>;
}

export interface ManagedIdentityCrypto {
  generateEnrollment(id: string): { code: string; hash: string; totpCiphertext: string };
  hashEnrollment(code: string): string;
  authenticatorKey(id: string, ciphertext: string): string;
  verifyTotp(id: string, ciphertext: string, code: string, at: Date): number | null;
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, digest: string | null): Promise<boolean>;
}

export const MANAGED_IDENTITY_REPOSITORY = Symbol('ManagedIdentityRepository');
export const MANAGED_IDENTITY_CRYPTO = Symbol('ManagedIdentityCrypto');

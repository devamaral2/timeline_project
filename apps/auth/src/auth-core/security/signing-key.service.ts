import { type KeyObject } from 'node:crypto';
import { AUTH_BADGE_TYPE, type AuthBadgePayload } from '@repo/runtime/auth-badge';
import { AUTH_BOX_REQUEST_TYPE, type AuthBoxRequestPayload } from '@repo/runtime/auth-box-request';
import { AUTH_RUN_TOKEN_TYPE, type AuthRunTokenPayload } from '@repo/runtime/auth-run-token';
import { SCREEN_TOKEN_TYPE, type ScreenTokenPayload } from '@repo/runtime/screen-token';
import { decryptSecret, encryptSecret } from './key-encryption';
import {
  signCompactJwt,
  signJwt,
  type SignAccessToken,
} from './jwt';
import type { PublicSigningJwk } from '../../domain/crypto/jwk';
import type { AuditEventInput } from '../../audit/audit-event';
import {
  generateSigningKey,
  privateKeyFromPem,
} from '../../domain/crypto/signing-key';
import { PostgresSigningKeyRepository, type NewStoredSigningKey, type StoredSigningKey } from './postgres-signing-key.repository';
import { SecretGenerator } from '../../common/secret-generator';
import type { SigningKeyForSigning } from '../../domain/users/user';

export class SigningKeyService {
  private privateKeys = new Map<string, KeyObject>();
  private snapshot = new Map<string, PublicSigningJwk>();
  private reloadPromise: Promise<void> | null = null;
  private negativeKids = new Map<string, number>();
  constructor(
    private readonly repository: PostgresSigningKeyRepository,
    private readonly kek: Buffer,
    private readonly secretGenerator: SecretGenerator,
  ) {}

  candidate(): NewStoredSigningKey {
    const material = generateSigningKey();
    return {
      kid: material.kid,
      publicJwk: material.publicJwk,
      encryptedPrivateKey: encryptSecret(material.privateKeyPem, this.kek, material.kid),
    };
  }
  async ensureActive(
    now: Date,
    audit: AuditEventInput,
  ): Promise<StoredSigningKey> {
    const key = await this.repository.ensureActive(
      this.candidate(),
      now,
      audit,
    );
    await this.reload();
    return key;
  }
  async rotate(now: Date, audit: AuditEventInput): Promise<StoredSigningKey> {
    const key = await this.repository.rotate(this.candidate(), now, audit);
    await this.reload();
    return key;
  }
  signAccessToken: SignAccessToken = (key, claims) =>
    signJwt(
      { ...claims, jti: this.secretGenerator.randomId() },
      { kid: key.kid, privateKey: this.privateKeyFor(key) },
    );
  /** O token por execucao (ADR 0061), com a chave que assina a sessao e um `typ` proprio. */
  signRunToken(key: SigningKeyForSigning, payload: Omit<AuthRunTokenPayload, 'jti'>): string {
    return signCompactJwt(
      AUTH_RUN_TOKEN_TYPE,
      { ...payload, jti: this.secretGenerator.randomId() },
      { kid: key.kid, privateKey: this.privateKeyFor(key) },
    );
  }
  /** O pedido de computador ao controlador (ADR 0061), com a mesma chave e um `typ` proprio. */
  signBoxRequest(key: SigningKeyForSigning, payload: Omit<AuthBoxRequestPayload, 'jti'>): string {
    return signCompactJwt(
      AUTH_BOX_REQUEST_TYPE,
      { ...payload, jti: this.secretGenerator.randomId() },
      { kid: key.kid, privateKey: this.privateKeyFor(key) },
    );
  }
  /** O cracha de um pedido repassado a um servico interno (ADR 0070), com a mesma chave e um `typ` proprio. */
  signBadge(key: SigningKeyForSigning, payload: Omit<AuthBadgePayload, 'jti'>): string {
    return signCompactJwt(
      AUTH_BADGE_TYPE,
      { ...payload, jti: this.secretGenerator.randomId() },
      { kid: key.kid, privateKey: this.privateKeyFor(key) },
    );
  }
  /** A credencial da tela do computador (ADR 0065), com a mesma chave e um `typ` proprio. */
  signScreenCredential(key: SigningKeyForSigning, payload: Omit<ScreenTokenPayload, 'jti'>): string {
    return signCompactJwt(
      SCREEN_TOKEN_TYPE,
      { ...payload, jti: this.secretGenerator.randomId() },
      { kid: key.kid, privateKey: this.privateKeyFor(key) },
    );
  }
  async publicKeyFor(kid: string): Promise<PublicSigningJwk | null> {
    const found = this.snapshot.get(kid);
    if (found) return found;
    const until = this.negativeKids.get(kid);
    if (until && until > Date.now()) return null;
    await this.reload();
    const reloaded = this.snapshot.get(kid) ?? null;
    if (!reloaded) this.negativeKids.set(kid, Date.now() + 5000);
    return reloaded;
  }
  publicJwks(): { keys: PublicSigningJwk[] } {
    return {
      keys: [...this.snapshot.values()].sort((a, b) =>
        a.kid.localeCompare(b.kid),
      ),
    };
  }
  private privateKeyFor(key: {
    kid: string;
    encryptedPrivateKey: string;
  }): KeyObject {
    let cached = this.privateKeys.get(key.kid);
    if (!cached) {
      cached = privateKeyFromPem(
        decryptSecret(key.encryptedPrivateKey, this.kek, key.kid),
      );
      this.privateKeys.set(key.kid, cached);
    }
    return cached;
  }
  private async reload(): Promise<void> {
    if (!this.reloadPromise)
      this.reloadPromise = this.repository
        .listPublishable()
        .then((keys) => {
          this.snapshot = new Map(keys.map((key) => [key.kid, key.publicJwk]));
          for (const key of keys) this.negativeKids.delete(key.kid);
        })
        .finally(() => {
          this.reloadPromise = null;
        });
    return this.reloadPromise;
  }
}

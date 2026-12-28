import type { AuthDatabase } from './client';
import { RequiredDependencyUnavailableError } from '../common/errors';
export async function checkReadiness(
  db: Pick<AuthDatabase, 'query'>,
  expectedVersion = 2,
): Promise<void> {
  try {
    await db.query('SELECT 1');
    const result = await db.query(
      'SELECT version FROM auth_schema_meta WHERE singleton = true',
    );
    if (result.rows[0]?.version !== expectedVersion)
      throw new Error('schema version is not ready');
    const active = await db.query(
      "SELECT 1 FROM signing_keys WHERE status = 'active' AND encrypted_private_key IS NOT NULL",
    );
    if (active.rowCount !== 1)
      throw new Error('active signing key is not ready');
  } catch (cause) {
    throw new RequiredDependencyUnavailableError('database unavailable', {
      cause,
    });
  }
}

/**
 * A versao que as migracoes deixam gravada em `auth_schema_meta`. Vive aqui
 * porque e ela que o `/health/ready` compara: um banco que nao passou pelas
 * migrations deste build precisa falhar no readiness em vez de atender pela
 * metade. Cada migracao nova sobe este numero junto com o seu `UPDATE`. A 9 e
 * a primeira em SQLite (ADR 0025); ate a 8 foi o Postgres. A 12 traz o pedido do box de cada usuario (ADR 0057), a 13, o estado
 * do computador dele (ADR 0064), a 14, a chave de acesso (ADR 0060), a 15, quem esta usando o computador (ADR 0064), a 16, os
 * limites por endereco (ADR 0083), a 17, as chaves de assinatura amarradas ao identificador (ADR 0025), a 18, as execucoes
 * cujo token nao vale mais (ADR 0087), e a 19, o programa dos modelos do computador (ADR 0100).
 */
export const AUTH_SCHEMA_VERSION = 19;

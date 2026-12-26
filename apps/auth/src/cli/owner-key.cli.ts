import { AccessKeyRepository } from "../auth-core/persistence/access-key.repository";
import { PostgresUserRepository } from "../auth-core/persistence/postgres-user.repository";
import { SystemClock } from "../common/clock";
import { CryptoSecretGenerator } from "../common/secret-generator";
import { getRuntimeEnv } from "../config/env";
import { findMonorepoRoot, loadRootEnv } from "../config/load-env";
import { openAuthDatabase } from "../db/client";
import { EnsureOwnerAccessKeyUseCase } from "../features/access-keys/usecases/ensure-owner-access-key.usecase";

const USAGE = "usage: owner-key --email EMAIL";
const context = { correlationId: "owner-key-cli", ipAddress: null, userAgent: null };

/**
 * A chave de acesso do dono desta maquina de desenvolvimento (ADR 0037), para o provisionamento da worktree: `status=reused` quando
 * a `BRAID_OWNER_ACCESS_KEY` do `.env.local` (ou do ambiente) ainda vale para a pessoa, ou `status=issued` e `key=` com uma nova. A
 * chave aparece uma unica vez, so na saida padrao: quem chama a guarda no `.env.local` e nao a imprime. So o hash fica no banco.
 */
async function main(): Promise<void> {
  const [flag, email, ...rest] = process.argv.slice(2);
  if (flag !== "--email" || !email || rest.length > 0) throw new Error(USAGE);
  const source = loadRootEnv(findMonorepoRoot(__dirname), process.env);
  if (source.NODE_ENV === "production") throw new Error("owner-key is disabled when NODE_ENV=production");

  const database = openAuthDatabase(getRuntimeEnv(source).databasePath);
  try {
    const current = source.BRAID_OWNER_ACCESS_KEY?.trim();
    const result = await new EnsureOwnerAccessKeyUseCase(
      new PostgresUserRepository(database),
      new AccessKeyRepository(database),
      new SystemClock(),
      new CryptoSecretGenerator(),
    ).execute({ email, ...(current ? { current } : {}), context });
    process.stdout.write(result.status === "issued" ? `status=issued\nuserId=${result.userId}\nkey=${result.key}\n` : `status=reused\nuserId=${result.userId}\n`);
  } finally {
    await database.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "owner-key failed");
  process.exitCode = 1;
});

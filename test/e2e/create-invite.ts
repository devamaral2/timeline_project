import { randomUUID } from "node:crypto";
import { PostgresInviteRepository } from "../../apps/auth/src/auth-core/persistence/postgres-invite.repository";
import { hashSecretToken, generateSecretToken } from "../../apps/auth/src/auth-core/security/secret-token";
import { openAuthDatabase } from "../../apps/auth/src/db/client";
import { inviteLink } from "../../apps/auth/src/domain/invites/invite";
import { ANONYMOUS_CONTEXT } from "../../apps/auth/src/common/request-context";
import { createTestUserForFile } from "../../apps/auth/src/testing/test-user";
import { webUrl } from "./web-url";

/**
 * Convite pendente como fixture: o mesmo repositorio que o endpoint admin usa grava o convidado `pending_invite`, o
 * papel e o hash do segredo; so o dono do e-mail (nenhum e-mail sai) recebe o link, aqui devolvido ao teste.
 * `expired` grava o prazo no passado, o que o produto trata como convite vencido.
 */
export async function createE2eInviteForFile(file: string, options: { expired?: boolean } = {}) {
  const databasePath = process.env.E2E_AUTH_DATABASE_PATH;
  if (!databasePath) throw new Error("E2E database was not started by Playwright globalSetup");
  const user = createTestUserForFile(file);
  const token = generateSecretToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (options.expired ? -60_000 : 7 * 24 * 60 * 60 * 1000));
  const database = openAuthDatabase(databasePath);
  try {
    const outcome = await new PostgresInviteRepository(database).createPendingUserWithAccessAndInvite({
      userId: user.id,
      email: user.email,
      name: user.name,
      roleKeys: ["member"],
      directPermissions: [],
      invite: { id: randomUUID(), tokenHash: hashSecretToken(token), expiresAt },
      issuerUserId: null as unknown as string, // sem emissor: o convite do e2e nao vem de um admin
      now,
      auditEvents: [{
        correlationId: "e2e-invite", actorUserId: null, action: "invite.created", targetType: "user", targetId: user.id,
        result: "succeeded", reason: null, metadata: {}, context: ANONYMOUS_CONTEXT, occurredAt: now,
      }],
    });
    if (outcome.kind !== "created") throw new Error(`E2E invite was not created: ${outcome.kind}`);
  } finally {
    await database.close();
  }
  return { ...user, token, link: inviteLink(new URL(webUrl()), token) };
}

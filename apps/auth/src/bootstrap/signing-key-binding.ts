import { createDecipheriv } from "node:crypto";
import { AUTH_TAG_BYTES, encryptSecret, isBoundSecret } from "../auth-core/security/key-encryption";
import type { AuthDatabase } from "../db/client";

/**
 * Recifra uma vez, na subida do auth, as chaves de assinatura guardadas sem o identificador amarrado (`iv.tag.ciphertext`,
 * como a release anterior gravava). O `kid` e a chave privada nao mudam, entao os tokens ja emitidos e as sessoes
 * continuam valendo. Numa transacao so, e quem ja esta no formato atual nao e tocado: repetir nao muda nada.
 *
 * So este arquivo sabe ler o formato antigo. Ele pode sair, com a chamada no `composition-root.ts`, quando:
 * - a producao ja tiver subido uma vez com ele;
 * - nenhum backup feito antes disso ainda precisar ser restaurado (um banco antigo restaurado volta no formato antigo, e
 *   sem este passo o auth nao abriria as chaves dele);
 * - a copia do Postgres (`db/copy-from-postgres.cli.ts`), que traz o formato antigo, tiver saido junto.
 */
export async function bindStoredSigningKeys(database: AuthDatabase, kek: Buffer): Promise<void> {
  await database.transaction(async (tx) => {
    const { rows } = await tx.query<{ kid: string; status: string; encrypted_private_key: string }>(
      "SELECT kid, status, encrypted_private_key FROM signing_keys WHERE encrypted_private_key IS NOT NULL",
    );
    // O formato antigo so e aceito enquanto o banco inteiro ainda e antigo. Depois disso, uma ativa nesse formato foi posta
    // ali por fora, e a subida e recusada; uma em aposentadoria e a que nao abriu na primeira vez, e segue como estava.
    if (rows.some((row) => isBoundSecret(row.encrypted_private_key))) {
      const outside = rows.find((row) => row.status === "active" && !isBoundSecret(row.encrypted_private_key));
      if (outside) {
        throw new Error(`A chave de assinatura ativa (${outside.kid}) voltou ao formato antigo num banco ja recifrado: a subida foi recusada.`);
      }
      return;
    }
    for (const row of rows) {
      let privateKeyPem: string;
      try {
        privateKeyPem = openUnbound(row.encrypted_private_key, kek);
      } catch (cause) {
        // Sem a ativa o auth nao assina nada: a subida falha, e a transacao desfaz o que ja tinha recifrado.
        if (row.status === "active") {
          throw new Error(
            `A chave de assinatura ativa (${row.kid}) nao abre com a AUTH_KEY_ENCRYPTION_KEY: nada foi recifrado.`,
            { cause },
          );
        }
        // Uma chave em aposentadoria nao assina mais: dela so se usa a publica.
        console.warn(`A chave de assinatura ${row.kid} (${row.status}) nao abre e ficou como estava.`);
        continue;
      }
      await tx.query("UPDATE signing_keys SET encrypted_private_key = $2 WHERE kid = $1", [
        row.kid,
        encryptSecret(privateKeyPem, kek, row.kid),
      ]);
    }
  });
}

function openUnbound(encoded: string, kek: Buffer): string {
  const [iv, tag, ciphertext, ...rest] = encoded.split(".").map((part) => Buffer.from(part, "base64url"));
  if (!iv || !tag || !ciphertext || rest.length > 0) throw new Error("Malformed encrypted secret");
  const decipher = createDecipheriv("aes-256-gcm", kek, iv, { authTagLength: AUTH_TAG_BYTES });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

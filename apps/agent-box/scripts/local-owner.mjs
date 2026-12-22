// O dono do box local (ADR 0057) e o ambiente que ele herda. Os dois scripts do computador de desenvolvimento (`dev.mjs` e
// `compose-dev.mjs`) passam por aqui: o dono nao e um id combinado a mao, e o usuario que o auth devolve para a chave de acesso
// (`bak_`) que a maquina guarda em `BRAID_OWNER_ACCESS_KEY`. Sem chave, com a chave recusada (revogada, vencida) ou com o auth
// que nao responde, nao ha dono e o box nao sobe (falha fechada). A chave e segredo: sai daqui so no corpo do pedido ao auth, e
// nunca no ambiente do box, que roda comandos com acesso aos arquivos do dono.
import { MACHINE_OWNER_KEY_VARIABLE, machineOwnerKeyFrom, createMachineOwner, waitForMachineOwner } from "@repo/runtime/machine-owner";

const OP_ACCESS = /(^|_)OP_(SERVICE_ACCOUNT_TOKEN|ENVIRONMENT_ID)$/;

/**
 * O ambiente que o box local herda: o do processo, sem o acesso a nenhum Environment do 1Password (`AUTH_OP_…`, `WORKER_OP_…`),
 * sem a chave do modelo da conferencia e sem a chave do dono (o box nao precisa dela: o dono chega a ele como
 * `AGENT_BOX_OWNER_USER_ID`, ja resolvido).
 */
export function boxInheritedEnv(source = process.env) {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name, value]) => value !== undefined && name !== "FREE_MODEL_API_KEY" && name !== MACHINE_OWNER_KEY_VARIABLE && name !== "AGENT_BOX_LOCAL_OWNER_USER_ID" && !OP_ACCESS.test(name),
    ),
  );
}

/**
 * O dono do box local: `{ owner }`, ou `{ reason }` com o que fazer, sem nunca citar a chave. Pergunta de novo por um tempo
 * (`wait`): sob o turbo o box sobe ao mesmo tempo que o auth.
 */
export async function resolveLocalOwner(source = process.env, options = {}) {
  const key = machineOwnerKeyFrom(source);
  if (!key) {
    return {
      reason: `sem a chave de acesso do dono: guarde uma chave de acesso (bak_…) em ${MACHINE_OWNER_KEY_VARIABLE} no .env.local (numa worktree, o pnpm worktree:provision a cria)`,
    };
  }
  const authInternalUrl = source.AUTH_INTERNAL_URL?.trim() || `http://127.0.0.1:${source.AUTH_INTERNAL_PORT || 3700}`;
  const owner = await waitForMachineOwner(createMachineOwner({ key, authInternalUrl, ...(options.fetch ? { fetch: options.fetch } : {}) }), options.wait);
  return owner ? { owner } : { reason: "o auth nao reconheceu a chave de acesso do dono (revogada, vencida ou o auth nao respondeu)" };
}

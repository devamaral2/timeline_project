// `pnpm secrets:check`: por Environment, so os NOMES que resolveram e os que faltam. Nunca um valor nem um id.
import { withFileAccess } from "./access-file.mjs";
import { inspectOnePasswordEnvironment, requireComplete } from "./loader.mjs";

const list = (names) => (names.length > 0 ? names.join(", ") : "nenhuma");

try {
  const inspected = await inspectOnePasswordEnvironment(withFileAccess(process.env));
  const { report, warnings, keys } = inspected;
  for (const { name, configured, resolved, missing } of report) {
    if (!configured) continue;
    console.log(`[1Password] Environment ${name}`);
    console.log(`  resolvidas: ${list(resolved)}`);
    console.log(`  faltam: ${list(missing)}`);
  }
  for (const warning of warnings) console.log(warning);
  // Recusa o mesmo que o `pnpm dev` recusaria, com a mesma mensagem.
  requireComplete(inspected, process.env.ONEPASSWORD_SCOPE);
  console.log(`[1Password] acesso confirmado: nada obrigatório falta (${keys.length} nomes no contrato)`);
} catch (cause) {
  console.error(cause instanceof Error ? cause.message : `[1Password] ${cause}`);
  process.exit(1);
}

// Sem import nenhum: a config do worker le o modo sem carregar o runtime dos agentes.

/**
 * O sanitizador do ambiente: `AGENT_INJECTION_GUARD=off` desliga; `required` liga sempre (sem `BONSAI_URL`, o conteudo de fora nao
 * entra); sem valor, liga quando ha `BONSAI_URL`. Um valor que nao e nenhum desses derruba a subida.
 */
export function injectionGuardMode(env: Readonly<Record<string, string | undefined>> = process.env): "on" | "off" {
  const mode = env.AGENT_INJECTION_GUARD?.trim() || "auto";
  if (mode === "off") return "off";
  if (mode === "required") return "on";
  if (mode === "auto") return env.BONSAI_URL?.trim() ? "on" : "off";
  throw new Error(`AGENT_INJECTION_GUARD precisa ser required, off ou vazio (recebi "${mode}")`);
}

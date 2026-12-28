import { MODEL_RETIRED_CODE } from "@repo/contracts";

/**
 * O atalho para Configurações nos erros do modelo e na falta de provedor: leva a "Provedores", onde a pessoa liga o serviço e troca
 * a chave. O modelo aposentado se troca em "Agentes", onde fica o modelo padrão.
 */
export const MODEL_SETTINGS_LINK_TEXT = "Abrir Configurações";

export function agentsHref(userId: string): string {
  return `/${userId}/agentes`;
}

export const connectionsHref = (userId: string): string => `/${userId}/conexoes`;

/** `text` é o que a pessoa leu: o servidor manda a Conexões quando a chave é de um provedor que ela acrescentou, e o atalho segue o texto. */
export function modelSettingsHref(userId: string, code?: string, text = ""): string {
  if (code === MODEL_RETIRED_CODE) return agentsHref(userId);
  return text.includes("Configurações → Conexões") ? connectionsHref(userId) : `/${userId}/provedores`;
}

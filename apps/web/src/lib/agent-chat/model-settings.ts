import { MODEL_RETIRED_CODE } from "@repo/contracts";

/**
 * O atalho para Configurações nos erros do modelo e na falta de provedor: leva a "Provedores", onde a pessoa liga o serviço, troca
 * a chave e vê os computadores dela com os modelos. O modelo aposentado se troca em "Agentes", onde fica o modelo padrão.
 */
export const MODEL_SETTINGS_LINK_TEXT = "Abrir Configurações";

export function agentsHref(userId: string): string {
  return `/${userId}/agentes`;
}

export function modelSettingsHref(userId: string, code?: string): string {
  return code === MODEL_RETIRED_CODE ? agentsHref(userId) : `/${userId}/provedores`;
}

/**
 * O atalho para Configurações nos erros do modelo (chave apagada, recusada, modelo aposentado) e na falta de provedor: leva à
 * página "Modelos e agentes", onde a pessoa liga o serviço, troca a chave e escolhe o modelo padrão.
 */
export const MODEL_SETTINGS_LINK_TEXT = "Abrir Configurações";

export function modelSettingsHref(userId: string): string {
  return `/${userId}/modelos-e-agentes`;
}

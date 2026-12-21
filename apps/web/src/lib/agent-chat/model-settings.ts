/**
 * O atalho para Configurações nos erros do modelo (chave apagada, recusada, modelo aposentado). Enquanto a tela de
 * Provedores (#482) não existir, ele leva ao Vault, onde a pessoa salva e troca as chaves dos provedores.
 */
export const MODEL_SETTINGS_LINK_TEXT = "Abrir Configurações";

export function modelSettingsHref(userId: string): string {
  return `/${userId}/vault`;
}

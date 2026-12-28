/** O que as Conexões dizem ao ligar um serviço por chave de API. O Android diz o mesmo (fixture `connections-service-key-texts`). */
export const SERVICE_KEY_TEXTS = {
  /** A seção nos detalhes do serviço. */
  title: "Chave de API",
  dialogTitle: (service: string) => `Conectar ${service}`,
  formLabel: (service: string) => `Chave de API de ${service}`,
  optional: (label: string) => `${label} (opcional)`,
  placeholder: "Cole a chave aqui",
  help: "A chave fica guardada no seu projeto do Composio.",
  /** Com uma conta já ligada. */
  anotherAccount: "Cada chave salva cria mais uma conta: para trocar, salve a nova e desconecte a antiga.",
  /** Nos serviços de `SEARCH_SERVICES`. */
  searchNote: "A pesquisa dos agentes não usa esta chave, e sim a que você salva em Configurações → Provedores.",
  getKey: (service: string) => `Pegar a chave em ${service}`,
  save: "Salvar no Composio",
  saving: "Salvando…",
  cancel: "Cancelar",
  saved: (service: string) => `Chave de ${service} salva no Composio.`,
  rejected: "O Composio não aceitou estes dados. Confira e tente de novo.",
  failed: "Não foi possível salvar a chave. Tente novamente.",
} as const;

/** Os serviços que a pesquisa dos agentes chama com a chave de Provedores, e não pelo Composio (ADR 0094). */
export const SEARCH_SERVICES: readonly string[] = ["exa", "firecrawl"];

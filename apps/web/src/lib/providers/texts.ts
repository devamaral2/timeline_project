// Da tela "Provedores", que o web não tem mais: quem importa é o gerador de fixtures do Android, até o #522 trocar a tela de lá.

/**
 * Os textos da tela "Provedores". Ficam fora do componente, sem React nem CSS, para o gerador de fixtures do mobile os
 * importar e o Android dizer o mesmo (spec #434, tickets #482 e #484). Os nomes e as situacoes das chaves ficam em
 * `labels.ts`.
 */
export const PROVIDERS_TEXTS = {
  eyebrow: "Modelos",
  title: "Provedores",
  settingsHint: "Modelos de IA, chaves e o modelo padrão",
  intro:
    "Ligue os provedores de IA com a sua chave e escolha o modelo padrão. A chave fica cifrada no Vault e só o agente usa, nas suas execuções. O roteador só aceita o OpenRouter; sem escolha, vale o modelo do app.",

  loading: "Carregando provedores…",
  empty: "Nenhum provedor disponível neste servidor.",
  emptyCatalog: "O catálogo de provedores ainda não foi publicado neste servidor. Tente de novo em instantes.",
  visitor: "Só quem entrou na própria conta liga provedores e escolhe o modelo padrão.",
  listFailure: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  sessionExpired: "Sua sessão venceu. Entre de novo para ver os seus provedores.",
  signInAgain: "Entrar de novo",
  notReady:
    "O vault não está pronto neste servidor. Não é possível salvar chaves agora; fale com quem cuida da instalação.",
  notReadySave: "O vault não está pronto neste servidor. Nada foi gravado.",

  searchLabel: "Buscar provedor",
  searchPlaceholder: "Nome do provedor ou do modelo",
  noResults: (query: string) => `Nenhum provedor encontrado para “${query}”.`,

  providersTitle: "Provedores",
  noKeySaved: "Nenhuma chave salva.",
  lastFour: (lastFour: string) => `termina em ${lastFour}`,
  lastFourHidden: "chave curta (final não mostrado)",
  currentLine: (status: string) => `Em uso: ${status}`,
  candidateLine: (lastFour: string | null, status: string) => `Nova chave: ${lastFour ?? "final não mostrado"} · ${status}`,
  swapKeepingPrevious: "A chave anterior continua valendo até a nova ser aceita.",
  candidateRejectedKeepingPrevious: "A chave nova foi recusada. A chave anterior continua valendo.",
  currentRejected: "O serviço passou a recusar esta chave. Salve outra para continuar usando o serviço.",
  candidateRejected: "O serviço recusou esta chave. Salve outra para tentar de novo.",
  checkFailed: "O serviço não respondeu. Salve a chave de novo para tentar outra vez.",
  checkFailedKeepingPrevious:
    "O serviço não respondeu à chave nova. A chave anterior continua valendo; salve de novo para tentar outra vez.",

  formLabel: (provider: string) => `Salvar chave de ${provider}`,
  keyField: (provider: string) => `Nova chave de ${provider}`,
  keyPlaceholder: "Cole a chave aqui",
  keyRequired: (provider: string) => `Digite a chave de ${provider}.`,
  save: "Salvar",
  replace: "Trocar",
  saveLabel: (provider: string, hasKey: boolean) => `${hasKey ? "Trocar" : "Salvar"} chave de ${provider}`,
  saving: "Salvando…",
  saveFailure: "Não foi possível salvar a chave. Confira a internet e tente de novo.",
  invalidKey: "A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos.",
  rateLimited: (wait: string) => `Você salvou chaves demais em pouco tempo. Espere ${wait} e tente de novo.`,
  savedAnnouncement: (provider: string, replacing: boolean) =>
    replacing
      ? `Nova chave de ${provider} salva. Conferindo… A anterior continua valendo até ser aceita.`
      : `Chave de ${provider} salva. Conferindo…`,

  delete: "Apagar",
  deleteLabel: (provider: string) => `Apagar chave de ${provider}`,
  deleteConfirmation: (provider: string) =>
    `Apagar a chave de ${provider}? O serviço deixa de ser usado nas próximas execuções. Não dá para desfazer.`,
  deleteNow: "Apagar agora",
  deleting: "Apagando…",
  deleted: (provider: string) => `Chave de ${provider} apagada`,
  deleteFailure: "Não foi possível apagar a chave. Ela continua salva: tente de novo.",
  cancel: "Cancelar",

  defaultTitle: "Modelo padrão",
  defaultIntro: "Vale para tudo o que o app faz em seu nome: chat, tarefas agendadas, títulos, resumos e transcrições.",
  defaultSelectLabel: "Escolher o modelo padrão",
  defaultSelectPlaceholder: "Escolha um modelo",
  defaultNoModels: "Ligue um provedor para escolher o modelo padrão.",
  defaultChoiceRequired: "Escolha um modelo para o padrão.",
  defaultUnset: "Nenhum modelo padrão escolhido. Ligue um provedor abaixo ou escolha um modelo para começar.",
  defaultReady: (model: string, provider: string, effort: string | null) =>
    effort ? `Em uso: ${model} (${provider}) · esforço ${effort.toLowerCase()}` : `Em uso: ${model} (${provider})`,
  defaultMissingKey: (model: string, provider: string) =>
    `Falta a chave do provedor ${provider} para o modelo ${model}. Salve a chave dele abaixo ou escolha outro modelo padrão.`,
  defaultRetired: (model: string, provider: string) =>
    `O modelo ${model} (${provider}) não está mais disponível. Escolha outro modelo padrão abaixo.`,
  defaultBadgeUnset: "Sem padrão",
  defaultBadgeReady: "Em uso",
  defaultBadgeMissingKey: "Sem chave",
  defaultBadgeRetired: "Aposentado",
  effortLabel: "Esforço",
  defaultSave: "Salvar modelo padrão",
  savingDefault: "Salvando…",
  defaultSaved: (model: string, provider: string) => `Modelo padrão salvo: ${model} (${provider}).`,
  defaultSaveFailure: "Não foi possível salvar o modelo padrão. Confira a internet e tente de novo.",
  defaultSaveKeyMissing: "A chave do provedor escolhido não está mais disponível. Salve a chave de novo ou escolha outro modelo.",
  defaultSaveKeyRefused: "O provedor recusou a chave. Salve outra ou escolha outro modelo.",
  defaultSaveModelRetired: "Esse modelo não está mais disponível. Escolha outro modelo padrão.",
  defaultSaveInvalidEffort: "Esse modelo não aceita o esforço escolhido. Escolha outro esforço.",

  routerTitle: "Roteador",
  routerIntro: "O roteador decide o destino das suas mensagens. Só o OpenRouter pode atender, com privacidade em cada pedido.",
  routerSelectLabel: "Modelo do roteador",
  routerSelectPlaceholder: "Escolha um modelo do OpenRouter",
  routerNoModels: "Ligue o OpenRouter para escolher um modelo para o roteador.",
  routerChoiceRequired: "Escolha um modelo para o roteador.",
  routerApp: "Usando o modelo do app.",
  routerReady: (model: string, provider: string) => `Usando: ${model} (${provider}).`,
  routerMissingKey: (provider: string) =>
    `Falta a chave do ${provider} para o modelo do roteador. Salve a chave dele abaixo ou escolha “Usar o modelo do app”.`,
  routerRefused: (provider: string) =>
    `O ${provider} recusou a sua chave para o modelo do roteador. Salve outra abaixo ou escolha “Usar o modelo do app”.`,
  routerRetired: (model: string, provider: string) =>
    `O modelo ${model} (${provider}) não está mais disponível para o roteador. Escolha outro do OpenRouter abaixo ou use o modelo do app.`,
  routerBadgeApp: "Modelo do app",
  routerBadgeReady: "Em uso",
  routerBadgeMissingKey: "Sem chave",
  routerBadgeRefused: "Chave recusada",
  routerBadgeRetired: "Aposentado",
  routerSave: "Salvar modelo do roteador",
  savingRouter: "Salvando…",
  routerSaved: (model: string) => `Modelo do roteador salvo: ${model}.`,
  routerUseApp: "Usar o modelo do app",
  routerCleared: "Roteador usando o modelo do app.",
  routerSaveFailure: "Não foi possível salvar o modelo do roteador. Confira a internet e tente de novo.",
  routerClearFailure: "Não foi possível voltar ao modelo do app. Confira a internet e tente de novo.",
  routerSaveKeyMissing: "A chave do OpenRouter não está mais disponível. Salve-a de novo ou use o modelo do app.",
  routerSaveKeyRefused: "O OpenRouter recusou a chave. Salve outra ou use o modelo do app.",
  routerSaveModelRetired: "Esse modelo não está mais disponível no OpenRouter. Escolha outro.",
  routerSavePrivacyUnsupported:
    "Esse provedor não garante a privacidade a cada pedido. Para o roteador, escolha um modelo do OpenRouter.",
} as const;

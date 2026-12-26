/**
 * Os textos da tela "Repositórios". Ficam fora do componente, sem React nem CSS, para o gerador de fixtures do mobile os
 * importar e o Android dizer o mesmo (#576).
 */
export const REPOSITORIES_TEXTS = {
  eyebrow: "Agente",
  title: "Repositórios",
  settingsHint: "Onde o agente trabalha sozinho no GitHub",
  intro:
    "Nos repositórios escolhidos, o agente cria branch agente/…, faz commit nela, abre e atualiza o PR dela e cria e comenta issue e PR sem perguntar. Merge, apagar e escrever na branch principal ele não faz sozinho.",
  advice:
    "Recomendado: salve um token do GitHub restrito a estes repositórios e proteja a branch principal deles no GitHub. O CI pode rodar o código da branch do agente com os segredos do repositório, e as regras daqui não substituem as do GitHub.",
  openProviders: "Abrir Provedores",

  field: "Repositório do GitHub",
  placeholder: "dono/nome",
  add: "Adicionar",
  adding: "Adicionando…",
  invalid: "Escreva como dono/nome, por exemplo ana/app.",
  addFailed: "Não foi possível escolher o repositório. Tente de novo.",

  confirmTitle: (repository: string) => `Escolher ${repository}?`,
  publicWarning: "O repositório é público: o agente poderá publicar nele sem perguntar.",
  unknownWarning: "Não deu para conferir se o repositório é público. Se for, o agente poderá publicar nele sem perguntar.",
  confirm: "Escolher mesmo assim",
  cancel: "Cancelar",

  listTitle: "Repositórios escolhidos",
  empty: "Nenhum repositório escolhido. O agente não escreve sozinho em nenhum.",
  publicRow: "Público: o agente pode publicar nele sem perguntar.",
  unknownRow: "Não deu para conferir se é público.",
  remove: "Remover",
  removeLabel: (repository: string) => `Remover ${repository}`,
  removeFailed: (repository: string) => `Não foi possível remover ${repository}. Tente de novo.`,
  added: (repository: string) => `${repository} escolhido.`,
  removed: (repository: string) => `${repository} removido.`,

  loading: "Carregando repositórios…",
  visitor: "Só quem entrou na própria conta vê os repositórios escolhidos.",
  listFailure: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  sessionExpired: "Sua sessão venceu. Entre de novo para ver os repositórios.",
  signInAgain: "Entrar de novo",
} as const;

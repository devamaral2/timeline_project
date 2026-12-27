/**
 * Os textos da tela "Repositórios". Ficam fora do componente, sem React nem CSS, para o gerador de fixtures do mobile os
 * importar e o Android dizer o mesmo (#576).
 */
export const REPOSITORIES_TEXTS = {
  eyebrow: "Agente",
  title: "Repositórios",
  settingsHint: "Onde o agente trabalha sozinho no GitHub",
  intro:
    "Nos repositórios escolhidos, o agente cria branch agente/…, faz commit nela, abre e atualiza o PR dela e cria e comenta issue e PR sem perguntar. Merge, apagar e escrever na branch principal ele só faz com o seu sim, a cada vez ou pelo que você sempre permitiu.",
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
  empty: "Nenhum repositório escolhido.",
  publicRow: "Público: o agente pode publicar nele sem perguntar.",
  unknownRow: "Não deu para conferir se é público.",
  remove: "Remover",
  removeLabel: (repository: string) => `Remover ${repository}`,
  removeFailed: (repository: string) => `Não foi possível remover ${repository}. Tente de novo.`,
  added: (repository: string) => `${repository} escolhido.`,
  removed: (repository: string) => `${repository} removido.`,

  permissionsTitle: "Sempre permitidas",
  permissionsIntro:
    "O que você marcou com “Sempre permitir neste repositório”. Cada linha libera só aquela ação naquele repositório, e tirar o repositório da lista de escolhidos não apaga estas.",
  permissionsEmpty: "Nada sempre permitido. O cartão de um pedido tem o botão “Sempre permitir neste repositório”.",
  since: (date: string) => `desde ${date}`,
  publicPermission: "Repositório público: o agente pode fazer isto nele sem perguntar.",
  stillChosen: "O repositório também está escolhido: remover esta linha não faz o agente voltar a perguntar.",
  removePermissionLabel: (action: string, repository: string) => `Remover ${action} em ${repository}`,
  removePermissionFailed: (action: string, repository: string) => `Não foi possível remover “${action}” em ${repository}. Tente de novo.`,
  permissionRemoved: (action: string, repository: string) => `Permissão removida: o agente volta a perguntar antes de “${action}” em ${repository}.`,
  permissionRemovedStillChosen: (action: string, repository: string) => `Permissão removida: “${action}” em ${repository} continua liberada pelo repositório escolhido.`,

  loading: "Carregando repositórios…",
  visitor: "Só quem entrou na própria conta vê os repositórios escolhidos.",
  listFailure: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  sessionExpired: "Sua sessão venceu. Entre de novo para ver os repositórios.",
  signInAgain: "Entrar de novo",
} as const;

/**
 * Os textos do que o agente faz no GitHub sem perguntar (ADR 0095): a chave nos detalhes do projeto e a lista em "Projetos". Ficam
 * fora do componente, sem React nem CSS, para o gerador de fixtures do mobile os importar e o Android dizer o mesmo (#576).
 */
export const REPOSITORIES_TEXTS = {
  autonomous: "O agente trabalha sozinho neste repositório",
  intro:
    "Ligado, o agente cria branch agente/…, faz commit nela, abre e atualiza o PR dela e cria e comenta issue e PR sem perguntar. Merge, apagar e escrever na branch principal ele só faz com o seu sim, a cada vez ou pelo que você sempre permitiu.",
  advice:
    "Recomendado: salve um token do GitHub restrito aos seus repositórios e proteja a branch principal no GitHub. O CI pode rodar o código da branch do agente com os segredos do repositório, e as regras daqui não substituem as do GitHub.",
  openProviders: "Abrir Provedores",
  autonomyFailed: "Não foi possível mudar isto. Tente de novo.",
  autonomyUnknown: "Não foi possível conferir se o agente trabalha sozinho neste repositório.",
  busy: "Salvando…",

  confirmTitle: (repository: string) => `Deixar o agente trabalhar sozinho em ${repository}?`,
  publicWarning: "O repositório é público: o agente poderá publicar nele sem perguntar.",
  unknownWarning: "Não deu para conferir se o repositório é público. Se for, o agente poderá publicar nele sem perguntar.",
  confirm: "Deixar mesmo assim",
  cancel: "Cancelar",

  permissionsTitle: "O que o agente faz no GitHub sem perguntar",
  permissionsIntro: "Remova uma linha para o agente voltar a perguntar. Tirar o repositório de um projeto também tira a permissão de trabalhar sozinho nele.",
  permissionsFailed: "Não foi possível carregar as permissões do agente no GitHub.",
  chosenAction: "Trabalha sozinho",
  publicRow: "Repositório público: o agente pode publicar nele sem perguntar.",
  unknownRow: "Não deu para conferir se é público.",
  since: (date: string) => `desde ${date}`,
  stillChosen: "O agente também trabalha sozinho neste repositório: remover só esta linha não o faz voltar a perguntar.",
  remove: "Remover",
  removeLabel: (action: string, repository: string) => `Remover ${action} em ${repository}`,
  removeFailed: (action: string, repository: string) => `Não foi possível remover “${action}” em ${repository}. Tente de novo.`,
  removed: (action: string, repository: string) => `Permissão removida: “${action}” em ${repository}.`,
} as const;

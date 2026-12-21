/**
 * Os textos da tela "Vault". Ficam fora do componente, sem React nem CSS, para o gerador de fixtures do mobile os
 * importar e o Android dizer o mesmo. Os nomes dos servicos e a situacao ficam em `labels.ts`.
 */
export const VAULT_TEXTS = {
  eyebrow: "Chaves",
  title: "Vault",
  settingsHint: "Suas chaves de IA e serviços, guardadas cifradas",
  intro:
    "Guarde aqui as suas chaves de IA e de serviços. Elas ficam cifradas e só o agente usa, nas suas execuções. Depois de salva, a chave nunca aparece de novo: você vê só os 4 últimos caracteres e se ela funciona. Ao trocar uma chave, a anterior continua valendo até a nova ser aceita.",

  loading: "Carregando chaves…",
  empty: "Você ainda não salvou nenhuma chave. Escolha um serviço abaixo para começar.",
  visitor: "Só quem entrou na própria conta vê as chaves do vault.",
  listFailure: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  sessionExpired: "Sua sessão venceu. Entre de novo para ver as suas chaves.",
  signInAgain: "Entrar de novo",
  notReady:
    "O vault não está pronto neste servidor. Não é possível salvar chaves agora; fale com quem cuida da instalação.",
  notReadySave: "O vault não está pronto neste servidor. Nada foi gravado.",

  servicesTitle: "Serviços",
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

  formLabel: (service: string) => `Salvar chave de ${service}`,
  keyField: (service: string) => `Nova chave de ${service}`,
  keyPlaceholder: "Cole a chave aqui",
  keyRequired: (service: string) => `Digite a chave de ${service}.`,
  save: "Salvar",
  replace: "Trocar",
  saveLabel: (service: string, hasKey: boolean) => `${hasKey ? "Trocar" : "Salvar"} chave de ${service}`,
  saving: "Salvando…",
  saveFailure: "Não foi possível salvar a chave. Confira a internet e tente de novo.",
  invalidKey: "A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos.",
  rateLimited: (wait: string) => `Você salvou chaves demais em pouco tempo. Espere ${wait} e tente de novo.`,
  savedAnnouncement: (service: string, replacing: boolean) =>
    replacing
      ? `Nova chave de ${service} salva. Conferindo… A anterior continua valendo até ser aceita.`
      : `Chave de ${service} salva. Conferindo…`,

  delete: "Apagar",
  deleteLabel: (service: string) => `Apagar chave de ${service}`,
  deleteConfirmation: (service: string) =>
    `Apagar a chave de ${service}? O serviço deixa de ser usado nas próximas execuções. Não dá para desfazer.`,
  deleteNow: "Apagar agora",
  deleting: "Apagando…",
  deleted: (service: string) => `Chave de ${service} apagada`,
  deleteFailure: "Não foi possível apagar a chave. Ela continua salva: tente de novo.",
  cancel: "Cancelar",
} as const;

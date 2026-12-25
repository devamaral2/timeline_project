/**
 * Os textos da tela "Vault". Ficam fora do componente, sem React nem CSS, para o gerador de fixtures do mobile os
 * importar e o Android dizer o mesmo. Os nomes dos servicos e a situacao ficam em `labels.ts`.
 */
export const VAULT_TEXTS = {
  eyebrow: "Chaves",
  title: "Vault",
  settingsHint: "As chaves que você salvou",
  intro:
    "As chaves que você salvou, guardadas cifradas. Só o agente as usa, nas suas execuções. Aqui você confere quais estão salvas e se funcionam; para salvar, trocar ou remover, vá a Provedores.",

  loading: "Carregando chaves…",
  empty: "Você ainda não salvou nenhuma chave.",
  visitor: "Só quem entrou na própria conta vê as chaves do vault.",
  listFailure: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  sessionExpired: "Sua sessão venceu. Entre de novo para ver as suas chaves.",
  signInAgain: "Entrar de novo",
  keysTitle: "Chaves salvas",
  openProviders: "Abrir Provedores",
  lastFour: (lastFour: string) => `termina em ${lastFour}`,
  lastFourHidden: "chave curta (final não mostrado)",
  currentLine: (status: string) => `Em uso: ${status}`,
  candidateLine: (lastFour: string | null, status: string) => `Nova chave: ${lastFour ?? "final não mostrado"} · ${status}`,
  swapKeepingPrevious: "A chave anterior continua valendo até a nova ser aceita.",
  candidateRejectedKeepingPrevious: "A chave nova foi recusada. A chave anterior continua valendo.",
  currentRejected: "O serviço passou a recusar esta chave. Salve outra em Provedores para continuar usando o serviço.",
  candidateRejected: "O serviço recusou esta chave. Salve outra em Provedores.",
  checkFailed: "O serviço não respondeu. Salve a chave de novo em Provedores.",
  checkFailedKeepingPrevious:
    "O serviço não respondeu à chave nova. A chave anterior continua valendo; salve de novo em Provedores.",
} as const;

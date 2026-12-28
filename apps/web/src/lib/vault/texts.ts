/**
 * Os textos da tela "Vault". Ficam fora do componente, sem React nem CSS, para o gerador de fixtures do mobile os
 * importar e o Android dizer o mesmo. Os nomes dos servicos e a situacao ficam em `labels.ts`.
 */
export const VAULT_TEXTS = {
  eyebrow: "Chaves",
  title: "Vault",
  settingsHint: "As chaves que você salvou",
  intro:
    "As chaves que você salvou, guardadas cifradas. Só o agente as usa, nas suas execuções. Aqui você confere se funcionam e remove as que não quer mais. Para salvar ou trocar, vá a Provedores; a do Composio e as dos outros provedores, a Conexões.",

  loading: "Carregando chaves…",
  empty: "Você ainda não salvou nenhuma chave.",
  visitor: "Só quem entrou na própria conta vê as chaves do vault.",
  listFailure: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  sessionExpired: "Sua sessão venceu. Entre de novo para ver as suas chaves.",
  signInAgain: "Entrar de novo",
  keysTitle: "Chaves salvas",
  openProviders: "Abrir Provedores",
  openConnections: "Abrir Conexões",
  /** Onde se salva a chave: a do Composio e as dos outros provedores, em Conexões; as demais, em Provedores. */
  providersPlace: "Provedores",
  connectionsPlace: "Conexões",
  lastFour: (lastFour: string) => `termina em ${lastFour}`,
  lastFourHidden: "chave curta (final não mostrado)",
  currentLine: (status: string) => `Em uso: ${status}`,
  candidateLine: (lastFour: string | null, status: string) => `Nova chave: ${lastFour ?? "final não mostrado"} · ${status}`,
  swapKeepingPrevious: "A chave anterior continua valendo até a nova ser aceita.",
  candidateRejectedKeepingPrevious: "A chave nova foi recusada. A chave anterior continua valendo.",
  currentRejected: (place: string) => `O serviço passou a recusar esta chave. Salve outra em ${place} para continuar usando o serviço.`,
  candidateRejected: (place: string) => `O serviço recusou esta chave. Salve outra em ${place}.`,
  checkFailed: (place: string) => `O serviço não respondeu. Salve a chave de novo em ${place}.`,
  checkFailedKeepingPrevious: (place: string) =>
    `O serviço não respondeu à chave nova. A chave anterior continua valendo; salve de novo em ${place}.`,
} as const;

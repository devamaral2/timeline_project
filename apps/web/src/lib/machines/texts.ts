/** Os textos dos computadores da pessoa (spec #501, ticket #526). Sem React nem CSS, para o gerador de fixtures do mobile os importar. */
export const MACHINE_TEXTS = {
  /** O nome de cada programa como via local de um serviço. */
  programWay: { claude: "Claude (local)", opencode: "OpenCode (local)", codex: "Codex (local)" },
  /** O nome curto, na lista dos computadores. */
  program: { claude: "Claude", opencode: "OpenCode", codex: "Codex" },
  /** O comando oficial de cada programa para entrar na conta; o app nunca vê a senha. */
  loginCommand: { claude: "claude auth login", opencode: "opencode auth login", codex: "codex login" },

  wayReady: (machine: string) => `No ${machine}, conectado agora`,
  waySignedOut: (machine: string) => `No ${machine}, entre na conta pelo terminal`,
  wayMissing: (machine: string) => `Não instalado no ${machine}`,
  wayOff: (machine: string, seen: string) => `No ${machine}, desligado, ${seen}`,
  /** O Claude Code do computador onde o próprio app roda (ADR 0037), que não depende do app do computador. */
  wayHost: "Com a sua conta, no computador que roda este app",
  ready: "Pronto",
  copy: "Copiar",
  copied: "Copiado",
  copyLabel: (command: string) => `Copiar o comando ${command}`,

  title: "Computadores",
  loading: "Carregando os computadores...",
  failed: "Não foi possível ler os computadores. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  empty: "Nenhum computador por aqui. Adicione este, para rodar modelos nele, ou entre com a mesma conta no app Candeia do seu computador.",
  add: "Adicionar este computador",
  listLabel: "Computadores",
  online: "Ligado",
  offline: (seen: string) => `Desligado, ${seen}`,
  os: { linux: "Linux", macos: "macOS", windows: "Windows" },
  appVersion: (version: string) => `App ${version}`,
  programState: {
    ready: "pronto",
    signed_out: "sem conta",
    missing: "não instalado",
  },
  programLine: (name: string, state: string) => `${name}: ${state}`,

  remove: "Remover",
  removeLabel: (machine: string) => `Remover o computador ${machine}`,
  removeQuestion: (machine: string) => `Remover ${machine} da lista?`,
  removeNote: "O programa dos modelos instalado pelo navegador para de funcionar nele. Já o app Candeia aberto com a sua conta volta à lista no próximo sinal: para parar, saia da conta no app.",
  confirmRemove: "Remover o computador",
  removing: "Removendo...",
  removeFailed: "Não foi possível remover o computador. Ele continua na lista: tente de novo.",
  removed: (machine: string) => `${machine} saiu da lista.`,

  /** "visto há ...": o último sinal de um computador desligado. */
  seenNow: "visto agora há pouco",
  seenMinutes: (minutes: number) => `visto há ${minutes} min`,
  seenHours: (hours: number) => `visto há ${hours} h`,
  seenDays: (days: number) => `visto há ${days} ${days === 1 ? "dia" : "dias"}`,
} as const;

/**
 * Os textos da tela "Chaves de acesso". Ficam fora do componente, sem React nem CSS, para o gerador de fixtures do
 * mobile os importar e o Android dizer o mesmo. Os blocos de configuracao e as validades vem de
 * `@repo/contracts/access-key`.
 */
export const ACCESS_KEY_TEXTS = {
  eyebrow: "MCP",
  title: "Chaves de acesso",
  intro:
    "Uma chave de acesso liga o seu agente (Claude Code, Codex ou outro) a este app. Com ela, o agente lê e altera as suas tarefas, notas e projetos como se fosse você. Guarde a chave como uma senha.",
  settingsHint: "Ligar o seu agente a este app pelo MCP",

  loading: "Carregando chaves…",
  empty: "Você ainda não tem nenhuma chave. Crie a primeira para ligar o seu agente.",
  visitor: "Só quem entrou na própria conta vê as chaves de acesso.",
  listFailure: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
  sessionExpired: "Sua sessão venceu. Entre de novo para ver as suas chaves.",
  signInAgain: "Entrar de novo",

  newKeyTitle: "Sua chave nova",
  newKeyWarning: "Copie agora: esta chave não será mostrada de novo.",
  newKeyField: "Chave nova",
  copyKey: "Copiar chave",
  keyCopied: "Chave copiada",
  dismissKey: "Já guardei a chave",

  setupTitle: "Configuração pronta",
  setupWithKey: "Escolha o seu agente e copie. A chave nova já vai dentro.",
  setupWithoutKey: "Escolha o seu agente, copie e troque COLE_SUA_CHAVE_AQUI pela chave que você guardou.",
  setupUnavailable: "O endereço do MCP não está configurado nesta instalação. Fale com quem cuida dela.",
  copy: "Copiar",
  copied: "Copiado",
  copySetupLabel: (agent: string) => `Copiar configuração do ${agent}`,
  setupCopied: (agent: string) => `Configuração do ${agent} copiada`,
  copyFailure: "Não foi possível copiar. Selecione o texto e copie à mão.",

  createTitle: "Criar chave",
  nameField: "Nome da chave",
  namePlaceholder: "Por exemplo: meu notebook",
  nameRequired: "Dê um nome para a chave.",
  validityField: "Validade",
  create: "Criar chave",
  creating: "Criando…",
  createFailure: "Não foi possível criar a chave. Confira a internet e tente de novo.",
  creationLimit: (wait: string) => `Você criou chaves demais em pouco tempo. Espere ${wait} e tente de novo.`,

  listTitle: "Suas chaves",
  lastFour: (lastFour: string) => `termina em ${lastFour}`,
  revoke: "Revogar",
  revokeLabel: (name: string) => `Revogar ${name}`,
  revokeConfirmation: (name: string) => `Revogar “${name}”? O agente que usa esta chave para de funcionar na hora. Não dá para desfazer.`,
  revokeNow: "Revogar agora",
  revoking: "Revogando…",
  cancel: "Cancelar",
  revoked: (name: string) => `Chave ${name} revogada`,
  revokeFailure: "Não foi possível revogar a chave. Ela continua valendo: tente de novo.",
} as const;

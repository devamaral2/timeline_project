import {
  type AgentFeatureCondition, type AgentFeatureGroup, type AgentSkillTopic, MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE, MODEL_RETIRED_CODE, type PersonAgentIcon, type PersonAgentKind,
} from "@repo/contracts";

/** Os textos da tela Agentes e da ficha (spec #509). Sem React nem CSS, para o gerador de fixtures do mobile os importar. */
export const AGENT_TEXTS = {
  section: "Configurações",
  settingsHint: "Quem responde e com qual modelo",
  back: "Voltar",
  title: "Agentes",
  intro: "O roteador lê quando usar cada um e passa o pedido adiante. Na dúvida, ele pergunta.",
  receiving: "Agentes que recebem pedidos",
  behind: "Trabalham por trás",
  noReceivers: "Sem agentes, a conversa responde a tudo.",
  create: "Criar agente",
  editAgent: (name: string) => `Editar ${name}`,
  rowLabel: (name: string, when: string, model: string, action: string) => `${name}. ${when}. Modelo: ${model}. ${action}`,
  changeRowModel: "Trocar o modelo",
  edit: "Editar",
  loading: "Carregando...",
  loadFailed: "Não deu para carregar os agentes.",
  retry: "Tentar de novo",
  visitor: "Os agentes são de quem é dono da conta. Esta é uma visão só de leitura.",

  newTitle: "Novo agente",
  editTitle: "Editar agente",
  submitNew: "Criar agente",
  submitEdit: "Salvar",
  creating: "Criando...",
  saving: "Salvando...",
  close: "Fechar a ficha",
  examples: "Comece de um exemplo",
  name: "Nome",
  namePlaceholder: "Ex.: Nutrição",
  changeIcon: (label: string) => `Trocar o ícone, agora: ${label}`,
  iconGroup: "Ícone do agente",
  when: "Quando usar",
  whenHelp: "O roteador lê isto para saber que pedidos são deste agente.",
  whenPlaceholder: "Ex.: refeições, receitas e lista de mercado",
  notChosen: "Não recebe pedidos, então o roteador não o escolhe.",
  how: "Como trabalhar",
  optional: "(opcional)",
  howPlaceholder: "Ex.: responda curto e use o que tenho em casa",
  access: "O que pode usar",
  featuresTitle: "Um por um",
  featuresHint: "O que fica desligado não existe para o agente.",
  closeFeatures: "Voltar para o agente",
  ownSkills: "Suas",
  appSkills: "Do app",
  tags: "Tags",
  searchFeatures: "Buscar em tudo",
  clearSearch: "Limpar a busca",
  results: (count: string) => (count === "1" ? "1 resultado" : `${count} resultados`),
  noResults: (query: string) => `Nada com “${query}”.`,
  noResultsHint: "A busca só vê o que as permissões deste agente oferecem.",
  allOn: "Tudo ligado",
  allOff: "Nada ligado",
  someOn: (on: string, total: string) => `${on} de ${total}`,
  turnAllOn: "Ligar tudo",
  turnAllOff: "Desligar tudo",
  localClaude: "O Claude (local) usa as ferramentas dele, no seu computador. O que você escolhe aqui não vale enquanto ele for o modelo deste agente. Do AGENTS.md, ele só recebe o nome e o Como trabalhar.",
  programs: "Programas do terminal",
  anyProgram: "Qualquer programa",
  chosenPrograms: "Só os que eu escolher",
  programsHelp: "Ajuda a evitar enganos, mas não é uma barreira: um programa ligado, como python3 ou git, pode abrir outros.",
  noPrograms: "Sem nenhum programa, o terminal só roda os comandos dele mesmo, como cd e echo.",
  addProgram: "Outro programa",
  programPlaceholder: "Ex.: docker",
  add: "Acrescentar",
  programInvalid: "Escreva só o nome do programa, sem espaços nem pastas.",
  programLimit: (limit: string) => `São no máximo ${limit} programas.`,
  instructionsTitle: "Instruções",
  instructionsHint: "O texto que o agente sempre segue. A base é do app e muda com o que ele pode usar; o que você escreve em Como trabalhar entra no fim.",
  openAgentFile: "Abrir o AGENTS.md",
  readSkillFiles: (name: string) => `Ver os arquivos de ${name}`,
  filesLoading: "Abrindo...",
  filesFailed: "Não deu para abrir os arquivos.",
  agentFileHint: "É só para ler. Para mudar o fim do texto, edite Como trabalhar na ficha.",
  skillFileHint: "É só para ler. O agente começa pelo SKILL.md e abre os outros quando ele pede.",
  rawFiles: "Texto bruto",
  renderedFiles: "Markdown",
  installSkill: "Instalar skill",
  installTitle: "Instalar skill",
  installClose: "Voltar",
  installHelp: "Uma skill é um texto que o agente segue. Instale só de quem você confia e leia antes no GitHub.",
  skillSource: "Repositório no GitHub",
  skillSourcePlaceholder: "Ex.: anthropics/skills",
  searchSkills: "Procurar",
  searchingSkills: "Procurando...",
  skillExamples: "Repositórios conhecidos",
  availableSkills: (source: string) => `Skills de ${source}`,
  installedSkills: "Instaladas",
  readSkill: "Ler no GitHub",
  readSkillLabel: (name: string) => `Ler ${name} no GitHub`,
  install: "Instalar",
  installLabel: (name: string) => `Instalar ${name}`,
  installing: "Instalando...",
  updateSkill: "Atualizar",
  updateSkillLabel: (name: string) => `Atualizar ${name}`,
  skillInstalled: "Instalada",
  skillFromApp: "Já vem com o app",
  skillNeedsComputer: "Traz programas: só serve a quem usa os arquivos do container.",
  skillOnlyWhenAsked: "Só entra quando você pede pelo nome.",
  installedOn: (name: string) => `${name} instalada e ligada neste agente. Salve o agente para valer.`,
  installedOff: (name: string) => `${name} instalada. Ela traz programas, então só aparece em agentes que usam os arquivos do container.`,
  updated: (name: string) => `${name} atualizada.`,
  skippedFiles: (count: string) => `Arquivos deixados de fora por serem imagem ou grandes demais: ${count}.`,
  removeSkillLabel: (name: string) => `Remover ${name}`,
  removeSkillTitle: (name: string) => `Remover ${name} de todos os agentes?`,
  skillRemoved: (name: string) => `${name} removida.`,
  skillFailed: "Não deu certo. Tente de novo.",
  createSkill: "Criar skill",
  editSkill: "Editar skill",
  editSkillLabel: (name: string) => `Editar ${name}`,
  editSkillHelp: "A mudança vale na hora em todos os agentes que usam esta skill.",
  createdSkill: "Criada por você",
  skillNamePlaceholder: "Ex.: notas-da-versao",
  skillDescription: "Descrição",
  skillDescriptionHelp: "O agente lê isto para saber quando usar a skill.",
  skillDescriptionPlaceholder: "Ex.: escreve as notas da versão. Use quando eu pedir o que mudou",
  skillInstructions: "Instruções",
  skillInstructionsHelp: "O passo a passo que ele segue. Aceita Markdown.",
  skillInstructionsPlaceholder: "1. Leia os commits desde a última tag.\n2. Escreva uma linha por mudança.",
  readySkill: "Ver pronto",
  backToSkill: "Voltar para o texto",
  skillOpenFailed: "Não deu para abrir a skill.",
  skillTaken: (name: string) => `${name} já existe. Escolha outro nome.`,
  skillCreated: (name: string) => `${name} criada e ligada neste agente. Salve o agente para valer.`,
  skillEdited: (name: string) => `${name} mudou em todos os agentes que a usam.`,
  removeSkill: "Remover skill",
  removeSkillNote: "O texto se perde.",
  model: "Modelo",
  changeModel: (model: string) => `Trocar o modelo, agora: ${model}`,
  modelsUnavailable: "Não deu para abrir os modelos. Confira se há um serviço ligado e tente de novo.",
  remove: "Remover agente",
  removeTitle: (name: string) => `Remover ${name}?`,
  confirmRemove: "Remover",
  removing: "Removendo...",
  cancel: "Cancelar",

  created: (name: string) => `${name} criado.`,
  saved: (name: string) => `${name} salvo.`,
  removed: (name: string) => `Agente removido: ${name}.`,

  saveFailed: "Não deu para salvar. Tente de novo.",
  removeFailed: "Não deu para remover. Tente de novo.",
} as const;

/** Os grupos de recursos, na ficha: as skills da pessoa têm o delas, e as do app se dividem pelo assunto. */
export type FeatureGroupKey = Exclude<AgentFeatureGroup, "skills"> | "skills.own" | `skills.${AgentSkillTopic}`;

export const GROUP_LABELS: Record<FeatureGroupKey, string> = {
  "skills.own": "Suas",
  "skills.internet": "Internet",
  "skills.computer": "Computador",
  "skills.code": "Código",
  "skills.planning": "Planejar",
  "skills.conversation": "Conversa",
  mcp: "Servidores MCP",
  app: "App",
  internet: "Internet",
  computer: "Computador",
  tools: "Scripts",
  commands: "Comandos do chat",
};

/** O que falta para um recurso ligado valer, abaixo da descrição dele. */
export const CONDITION_TEXTS: Record<AgentFeatureCondition, string> = {
  asked: "Só se você pedir",
  desktop: "Precisa de Tela inteira",
};

export type FeatureTabKey = "skills" | "mcp" | "tools" | "commands";

/** As abas de "O que pode usar", uma para cada tipo de coisa que o agente usa (ADR 0108): o que é, e os grupos dela. */
export const FEATURE_TABS: readonly { tab: FeatureTabKey; title: string; hint: string; groups: readonly FeatureGroupKey[] }[] = [
  {
    tab: "skills", title: "Skills", hint: "Textos que ensinam um jeito de trabalhar. O agente lê quando o assunto pede, e nenhuma dá ferramenta nova.",
    groups: ["skills.own", "skills.internet", "skills.computer", "skills.code", "skills.planning", "skills.conversation"],
  },
  {
    tab: "mcp", title: "MCP", hint: "Serviços de fora que emprestam as ferramentas deles. Exa, Firecrawl, GitHub e ai-memory também precisam da sua chave em Provedores.",
    groups: ["mcp"],
  },
  {
    tab: "tools", title: "Ferramentas", hint: "Ações prontas que já vêm com o app, como criar uma tarefa, ler uma página ou usar o computador.",
    groups: ["app", "internet", "computer", "tools"],
  },
  { tab: "commands", title: "Comandos", hint: "O que você digita no chat. Vale o agente que respondeu por último na conversa.", groups: ["commands"] },
];

/** De onde começar, para quem ainda não tem um repositório em mente. */
export const SKILL_SOURCES: readonly string[] = ["anthropics/skills", "vercel-labs/agent-skills"];

export const ICON_LABELS: Record<PersonAgentIcon, string> = {
  code: "Código", search: "Lupa", glasses: "Óculos", shield: "Escudo", bot: "Robô", lightbulb: "Lâmpada", apple: "Maçã",
  wallet: "Carteira", house: "Casa", "heart-pulse": "Coração", dumbbell: "Halter", "book-open": "Livro",
  "graduation-cap": "Formatura", plane: "Avião", car: "Carro", "shopping-cart": "Carrinho", "calendar-days": "Calendário",
  mail: "Carta", "pen-line": "Caneta", "chart-line": "Gráfico", scale: "Balança", wrench: "Ferramenta", music: "Música",
  "paw-print": "Pata",
};

/** O que faz quem trabalha por trás, antes de "Não recebe pedidos...". */
export const BEHIND_NOTES: Record<Exclude<PersonAgentKind, "receiver">, string> = {
  checker: "Confere sozinho tudo que vem da internet, antes de os outros agentes lerem.",
  helper: "Os outros agentes chamam este quando precisam de ajuda.",
};

/** Por que quem trabalha por trás não tem recursos para ligar. */
export const BEHIND_LIMITS: Record<Exclude<PersonAgentKind, "receiver">, string> = {
  checker: "Nenhuma ferramenta: ele só lê e confere.",
  helper: "Só lê páginas da internet, e só quando o agente que o chamou também pode.",
};

/** O que acontece ao remover, por tipo. */
export const REMOVE_NOTES: Record<PersonAgentKind, string> = {
  receiver: "O roteador deixa de escolher este agente. As conversas antigas continuam.",
  checker: "A conferência do que vem da internet continua, com o modelo do app.",
  helper: "Os outros agentes continuam pedindo ajuda, com o modelo da conversa.",
};

/** As recusas do modelo escolhido na ficha, ditas ao lado dele. */
export const MODEL_REFUSALS: Record<string, string> = {
  [MODEL_KEY_MISSING_CODE]: "Falta a chave deste modelo. Ligue o serviço em Provedores ou escolha outro.",
  [MODEL_KEY_REFUSED_CODE]: "O serviço recusou a sua chave. Salve outra em Provedores ou escolha outro modelo.",
  [MODEL_RETIRED_CODE]: "Este modelo não está disponível. Escolha outro.",
  model_privacy_unsupported: "Por privacidade, o Verificador só aceita modelos pelo OpenRouter. Escolha outro.",
  invalid_input: "Este modelo não aceita essa escolha. Escolha outro.",
};

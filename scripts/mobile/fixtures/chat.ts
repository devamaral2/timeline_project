/**
 * Fixtures do chat com o agente: as respostas de `POST/GET /api/requests*` validadas pelo `requestSchema` do
 * contrato e as saídas das funções do web que o chat usa (`answerChoices`, `choiceLabel`, `shortUrl`,
 * `remarkAnswer`, `parseChatCommand`, `parseCommand`, `agentChatStepsOf`, `traceDuration`, `timelineBars`,
 * `requestWithWindow`, `messageWithWindow`, `requestEntityRef`, os textos de erro, `parseClaudeCommand`, `isWholeClaudeCommand`) e as da
 * lista da barra "/" (`commandItems`, `appCommandsFor`, `personCommandsFor`, `commandOwnersText`).
 *
 * O `css-stub` vem primeiro: os componentes do chat importam módulos CSS, que o Node não lê.
 */
import "../css-stub";
import { effectiveEffort, effectiveSelection, MODEL_EFFORTS, type ModelCompanyDto, type ModelEffort } from "../../../packages/contracts/src/agent/model.dto";
import { APP_CHAT_COMMANDS, CHAT_THEME_OPTIONS } from "../../../packages/contracts/src/chat-commands";
import { claudeCommandsSchema, personChatCommandsSchema, requestSchema } from "../../../packages/contracts/src/schemas";
import { CHAT_TEXT_MAX_LENGTH } from "../../../packages/contracts/src/agent/chat-text";
import { CHAT_TEXT_CUT_NOTICE } from "../../../apps/web/src/lib/agent-chat/chat-texts";
import { answerChoices, choiceLabel, remarkAnswer, shortUrl } from "../../../apps/web/src/lib/agent-chat/answer-format";
import { parseChatCommand } from "../../../apps/web/src/lib/agent-chat/chat-mode-command";
import {
  type StoredModelSelection, defaultSelectionState, modelName, providerName, providerOffText, resolveSelection, withProvider,
} from "../../../apps/web/src/lib/agent-chat/model-selection";
import { agentChatStepsOf } from "../../../apps/web/src/lib/agent-chat/agent-chat-steps";
import { pendingStepLabel } from "../../../apps/web/src/lib/agent-chat/pending-step";
import {
  type AgentChatMessage, type AgentChatPending, agentFailureText, type ChatFailureCode,
} from "../../../apps/web/src/lib/agent-chat/use-agent-chat";
import { entityChangeLabel, requestEntityRef } from "../../../apps/web/src/components/hub/entity-rows";
import {
  appCommandsFor, commandGroup, type CommandItem, commandItems, commandOwnersText, completedCommand, isWholeClaudeCommand, isWholeCommand, parseClaudeCommand, parseCommand, personCommandOf, personCommandsFor,
} from "../../../apps/web/src/components/hub/hub-commands";
import { messageWithWindow, requestWithWindow } from "../../../apps/web/src/components/hub/agent-chat-panel";
import { timelineBars, traceDuration } from "../../../apps/web/src/components/hub/agent-trace";
import { optionsOf } from "./model-companies";
import { PERSONAL_PROJECT } from "./project";

type RequestInput = Record<string, unknown> & { id: string };

function request(input: RequestInput) {
  return requestSchema.parse({
    kind: "request",
    route: "steps",
    status: "queued",
    title: "Pedido",
    project: PERSONAL_PROJECT,
    createdAt: "2026-09-14T14:48:00.000Z",
    updatedAt: "2026-09-14T14:48:00.000Z",
    steps: [],
    entities: [],
    ...input,
  });
}

const FIRST = "R00000000000000000000000A1";
const SECOND = "R00000000000000000000000A2";

const queued = request({ id: FIRST, status: "queued", title: "Criar a reunião de sexta", text: "Criar a reunião de sexta" });

const running = request({
  ...queued,
  status: "running",
  steps: [
    { id: "s1", agent: "router", label: "Entendendo o pedido", status: "completed" },
    { id: "s2", agent: "task", label: "Criando a tarefa", status: "running" },
    { id: "s3", agent: "writer", label: "Escrevendo a resposta", status: "queued" },
  ],
  progress: "Criando a tarefa…",
});

const done = request({
  ...queued,
  status: "completed",
  updatedAt: "2026-09-14T14:48:09.000Z",
  steps: [
    { id: "s1", agent: "router", label: "Entendendo o pedido", status: "completed" },
    { id: "s2", agent: "task", label: "Criando a tarefa", status: "completed" },
    { id: "s3", agent: "writer", label: "Escrevendo a resposta", status: "completed" },
  ],
  entities: [
    { kind: "task", id: "task-new", name: "Reunião de sexta", operation: "create", linkedTo: [] },
    { kind: "artifact", id: "art-new", name: "Pauta da reunião", artifactType: "text", operation: "update", linkedTo: [{ kind: "task", id: "task-new" }] },
    { kind: "task", id: "task-gone", name: "Reunião antiga", operation: "delete", linkedTo: [] },
  ],
  message: "Criei a tarefa para sexta às 10h.",
});

/** Um registro de um tipo da pessoa em cada operação: a linha diz "Registro", não "Nota". */
const CUSTOM_RECORDS = (["create", "update", "delete"] as const).map((operation) =>
  ({ kind: "artifact", id: `record-${operation}`, name: "Conta de luz", artifactType: "custom", operation, linkedTo: [] }));

const queryDone = request({
  ...queued,
  id: SECOND,
  status: "completed",
  title: "O que tenho amanhã?",
  text: "O que tenho amanhã?",
  steps: [
    {
      id: "q1",
      agent: "query",
      label: "Consultando a agenda",
      status: "completed",
      result: { columns: ["Tarefa", "Início"], rows: [["Dentista", "09:00"], ["Almoço", null]], truncated: true },
    },
  ],
  message: "Você tem duas tarefas amanhã.",
});

const failed = request({
  ...queued,
  status: "failed",
  errorCode: "conflict",
  steps: [{ id: "s1", agent: "router", label: "Entendendo o pedido", status: "failed" }],
});

/** O agente parou numa pergunta (ADR 0046): a execucao `awaiting_user` chega a API de pedidos como `waiting`, com a pergunta. */
const asksUser = request({
  ...queued,
  status: "waiting",
  updatedAt: "2026-09-14T14:48:09.000Z",
  steps: [{ id: "s1", agent: "router", label: "Entendendo o pedido", status: "completed" }],
  message: "Qual dos seus repositórios você quer baixar?",
});

const cancelled = request({ ...queued, status: "cancelled", errorCode: "cancelled", steps: [{ id: "s1", agent: "router", label: "Entendendo o pedido", status: "cancelled" }] });

const agentTrace = (status: "running" | "done", withAnswer: boolean) => ({
  route: "model",
  status,
  startedAt: "2026-09-14T14:48:00.000Z",
  durationMs: withAnswer ? 4200 : undefined,
  fields: [{ label: "Modelo", value: "gpt-x" }],
  entries: [
    { id: "t0", kind: "request", label: "Pedido", status: "done", startedAt: "2026-09-14T14:48:00.000Z", durationMs: 20 },
    { id: "t1", kind: "thought", label: "Pensou", status: "done", startedAt: "2026-09-14T14:48:00.500Z", durationMs: 900, sections: [{ title: "Raciocínio", text: "Preciso ver a agenda." }] },
    { id: "t2", kind: "tool", label: "Executou um comando", source: "terminal", summary: "ls /opt/data", status: withAnswer ? "done" : "running", startedAt: "2026-09-14T14:48:01.500Z", durationMs: withAnswer ? 1500 : undefined, sections: [{ title: "Entrada", text: "ls /opt/data", code: true }] },
    { id: "t3", kind: "tool", label: "Esperando", status: "pending" },
    ...(withAnswer ? [{ id: "t4", kind: "answer", label: "Resposta", status: "done", startedAt: "2026-09-14T14:48:03.500Z", durationMs: 600 }] : []),
  ],
});

// O modo modelo (ADR 0019): as ferramentas da agenda no rastro e a escolha no pedido.
const MODEL_SELECTION = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } as const;
const modelTrace = (status: "running" | "done") => ({
  route: "model",
  status,
  startedAt: "2026-09-14T14:48:00.000Z",
  durationMs: status === "done" ? 3100 : undefined,
  fields: status === "done" ? [{ label: "Modelo", value: "claude-sonnet-5-5" }, { label: "Provedor", value: "Anthropic" }] : [],
  entries: [
    { id: "request", kind: "request", label: "Pedido", status: "done", startedAt: "2026-09-14T14:48:00.000Z" },
    { id: "thought-1", kind: "thought", label: "Pensou", status: "done", startedAt: "2026-09-14T14:48:00.400Z", sections: [{ title: "Raciocínio", text: "Ver a agenda de amanhã." }] },
    { id: "toolu_1", kind: "tool", label: "Listou a agenda", source: "list_agenda_tasks", status, startedAt: "2026-09-14T14:48:01.000Z" },
  ],
});
const modelAccepted = request({ id: FIRST, route: "model", status: "running", title: "O que tenho amanhã?", text: "O que tenho amanhã?", model: MODEL_SELECTION, trace: modelTrace("running") });
const modelDone = request({ ...modelAccepted, status: "completed", message: "Amanhã você tem dentista às 9h.", trace: modelTrace("done") });
// `GET /api/requests/model/options`: o que o servidor oferece (a OpenAI não tem chave neste ambiente).
const PROVIDERS = [
  {
    id: "anthropic",
    name: "Anthropic",
    models: [{ id: "claude-opus-5-5", name: "Opus 5.5" }, { id: "claude-sonnet-5-5", name: "Sonnet 5.5" }],
    defaultModel: "claude-sonnet-5-5",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    models: [{ id: "google/gemini-4-neon", name: "Gemini 4 Neon" }, { id: "meta/llama-5", name: "Llama 5" }],
    defaultModel: "meta/llama-5",
  },
];
const modelOptions = optionsOf({ providers: PROVIDERS, efforts: ["low", "medium", "high", "max"], default: MODEL_SELECTION });

// O padrão gravado da pessoa não dá para usar (a chave do OpenRouter foi apagada): o servidor devolve o primeiro provedor ligado
// como `default` e o dela em `unavailableDefault`, e o app usa o dela, sem trocar de provedor em silêncio (spec #434).
const UNAVAILABLE_DEFAULT = { provider: "openrouter", model: "google/gemini-4-neon", effort: "high" } as const;
const modelOptionsUnavailableDefault = optionsOf({
  providers: [PROVIDERS[0]!],
  efforts: ["low", "medium", "high", "max"],
  default: MODEL_SELECTION,
  unavailableDefault: UNAVAILABLE_DEFAULT,
});
// O catálogo de provedores é o do servidor: um provedor que o app não nomeia (a chave do Groq) chega como qualquer outro.
const modelOptionsExtraProvider = optionsOf({
  providers: [
    ...PROVIDERS,
    { id: "groq", name: "Groq", models: [{ id: "llama-5-70b", name: "Llama 5 70B" }], defaultModel: "llama-5-70b" },
  ],
  efforts: ["low", "medium", "high", "max"],
  default: { provider: "groq", model: "llama-5-70b", effort: "low" },
});

// O Claude Code da assinatura (ADR 0037): o provedor que so existe em desenvolvimento, com os modelos que o `claude` anuncia.
const CLAUDE_CODE_SELECTION = { provider: "claude_code", model: "default", effort: "medium" } as const;
const WITH_CLAUDE = {
  providers: [
    ...PROVIDERS,
    { id: "claude_code", name: "Claude (local)", models: [{ id: "default", name: "Padrão do Claude Code" }, { id: "haiku", name: "Haiku" }], defaultModel: "default" },
  ],
  efforts: ["low", "medium", "high", "max"],
  default: MODEL_SELECTION,
};
const modelOptionsWithClaude = optionsOf(WITH_CLAUDE);
// O padrão da pessoa é a assinatura (`default`) ou o Haiku dela: o seletor abre nela, sem nada guardado no aparelho.
const modelOptionsClaudeDefault = optionsOf({ ...WITH_CLAUDE, default: CLAUDE_CODE_SELECTION });
const modelOptionsClaudeHaiku = optionsOf({ ...WITH_CLAUDE, default: { provider: "claude_code", model: "haiku", effort: "low" } });
const claudeAccepted = request({ id: FIRST, route: "model", status: "running", title: "/context", text: "/context", model: CLAUDE_CODE_SELECTION, trace: modelTrace("running") });
const claudeDone = request({ ...claudeAccepted, status: "completed", message: "Contexto: 12% usado.", trace: modelTrace("done") });
// `GET /api/requests/model/claude-code/commands`: nativos e de plugins; `tarefa` tem o nome de um comando do app.
const claudeCommands = claudeCommandsSchema.parse({
  commands: [
    { name: "compact", description: "Clear conversation history but keep a summary in context", argumentHint: "<optional custom summarization instructions>", source: "builtin" },
    { name: "context", description: "Visualize current context usage", argumentHint: "", source: "builtin" },
    { name: "cost", description: "Show the total cost and duration of the current session", argumentHint: "", aliases: ["usage"], source: "builtin" },
    { name: "engineering:code-review", description: "Review code changes for security, performance, and correctness", argumentHint: "<PR URL or diff>", source: "custom" },
    { name: "Review", description: "Review a pull request", argumentHint: "", source: "custom" },
    { name: "tarefa", description: "Uma skill com o nome de um comando do app", argumentHint: "", source: "custom" },
  ],
});
const CLAUDE_COMMAND_INPUTS = [
  "/", "/co", "/con", "/cont", "/context", "/CONTEXT", "/usa", "/usage", "/cost", "/code", "/eng", "/engineering:code-review", "/rev", "/review",
  "/tarefa", "/h", "/compact keep the plan", "/context ", "/context\u00a0", "compact", "/x", "",
];
// Os comandos que a pessoa pode mandar como mensagem (ADR 0106): um da conversa, uma skill de um agente, uma de dois e um servidor MCP.
const PROGRAMMER = { id: "ag-programmer", name: "Programador", icon: "code" };
const RESEARCHER = { id: "ag-researcher", name: "Pesquisador", icon: "search" };
const REVIEWER = { id: "ag-reviewer", name: "Revisor", icon: "glasses" };
const personCommands = personChatCommandsSchema.parse({
  commands: [
    { name: "compact", source: "chat", label: "Resumir a conversa", description: "Libera espaço para continuar nela", argumentHint: "o que manter", agents: [] },
    { name: "email", aliases: ["gmail"], source: "chat", label: "Usar o Gmail", description: "Liga o Gmail nesta conversa, sem os agentes", argumentHint: "o que fazer", agents: [] },
    { name: "tdd", source: "skill", label: "tdd", description: "Test-driven development.", argumentHint: "o pedido", agents: [PROGRAMMER] },
    { name: "code-review", source: "skill", label: "code-review", description: "Revisão em dois eixos.", argumentHint: "o pedido", agents: [PROGRAMMER, REVIEWER] },
    { name: "research", source: "skill", label: "research", description: "Pesquisa em fontes primárias.", argumentHint: "o pedido", agents: [PROGRAMMER, RESEARCHER, REVIEWER] },
    { name: "context7", source: "mcp", label: "Context7", description: "Documentação de bibliotecas.", argumentHint: "o pedido", agents: [PROGRAMMER] },
  ],
});
const COMMAND_PROJECTS = [{ id: "p1", name: "diario" }, { id: "p2", name: "Braid" }, { id: "p3", name: "Casa nova" }];
const LIST_INPUTS = [
  "/", "/res", "/research", "/tdd", "/TDD", "/td", "/tdd ", "/tdd escreva um teste", "/review", "/comp", "/compact", "/gmail", "/context", "/context7", "/model", "/modelo oi", "/Conexões",
  "/provedores agora", "/app_theme", "/app_theme ", "/tema dark", "/tema azul", "/tema pre", "/projects", "/projects ", "/projetos diário", "/projects nova", "/projects nenhum", "/app", "/xyz", "oi", " /tdd", "",
];
/** O que cada linha da lista mostra e faz: o tipo, o nome, o grupo, o que completar põe no campo e se o digitado já é o nome inteiro. */
function commandRow(input: string, item: CommandItem) {
  const name = item.kind === "option" ? item.option.value : item.kind === "app" ? item.command.slug : item.command.name;
  return { kind: item.kind, name, group: commandGroup(item), completed: completedCommand(item), whole: isWholeCommand(input, item) };
}
const WHOLE_INPUTS = ["/cost", "/usage", "/USAGE", " /cost ", "/co", "/cost x", "cost", "/review", "/Review", "/engineering:code-review", "/code-review"];

// A lista de pedidos abertos do servidor: as conversas (`chat`) com turno aberto vao para a faixa "Em andamento"; o pedido de
// voz e o que terminou ficam de fora.
const listed = [
  request({ id: "R00000000000000000000000C3", kind: "chat", status: "running", title: "Criar nota de compras", text: "Criar nota de compras", steps: [{ id: "c1", agent: "note", label: "Criando a nota", status: "running" }] }),
  request({ id: "R00000000000000000000000C2", kind: "chat", route: "model", status: "running", title: "Resumir meu e-mail", text: "Resumir meu e-mail" }),
  request({ id: "R00000000000000000000000C1", kind: "chat", status: "completed", title: "Já terminou", text: "Já terminou" }),
  request({ id: "R00000000000000000000000C0", route: "voice", status: "running", title: "Voz aberta" }),
  request({ id: "R00000000000000000000000B9", kind: "chat", route: "steps", status: "waiting", title: "Sem texto" }),
];

/** A conversa que esta tela enviou (`FIRST`) e outra de fora, as duas abertas: so a de fora vai para a faixa. */
const listedWithFirst = [
  request({ id: FIRST, kind: "chat", status: "running", title: "Criar a reunião de sexta", text: "Criar a reunião de sexta" }),
  request({ id: "R00000000000000000000000C3", kind: "chat", status: "running", title: "Criar nota de compras", text: "Criar nota de compras" }),
];

const CHOICE_TEXTS = [
  'Diga "só gmail" ou "com calendar e drive".',
  'Escolha “hoje”, “amanhã” ou “segunda”.',
  'Quer "sim"?',
  'Diga "a", "b", "c", "d" ou "e".',
  'Diga "ok", "não" e "talvez".',
  'Depois eu digo "uma" mas antes "duas" ou "três".',
  '"um" separa "dois" tudo "três"',
  'Fale "x" ou "y"',
  'Primeiro "alfa" ou "beta" e depois "gama" ou "delta".',
  'Diga "mesma" ou "mesma".',
  'Aspas "inicial e depois ""vazio"" ou "ok ok".',
  'Escreva "um texto bem longo que passa dos quarenta e oito caracteres com certeza" ou "curto".',
  "Sem aspas nenhuma aqui.",
  'Ou, em inglês: "yes" or "no".',
  'Prefere "café", "chá" ou "água"?',
];

const CHOICE_LABELS = ["só gmail", "éclair", "çedilha", "Já maiúscula", "ábaco ", "1 número", "", "ß"];

const URLS = [
  "https://www.example.com/",
  "http://example.com/caminho?x=1#topo",
  "https://example.com/um/dois/tres/quatro/cinco/seis/sete/oito",
  "https://exemplo-de-dominio-muito-longo.com.br/pasta/arquivo-com-nome-longo.html",
  "https://exemplo-de-dominio-muito-longo-mesmo-demais-para-caber.com.br",
  "www.nada.com",
];

const CHAT_COMMANDS = [
  // `/hermes` deixou de ser comando: vira pedido comum (resultado `null`).
  "/hermes", "/hermes  oi tudo bem", "/app", "/assistente", "/sair", " /sair ", "/appx", "oi /hermes", "hermes",
  "/claude", "/Claude o que tenho amanhã?", "/claudes oi", "claude",
  "/modelo", "/MODELO  qual a previsão?", "/openai", "/OpenAI resuma o dia", "/openrouter", "/openrouter\nlinha dois", "/modelos", "/modelo   ", "oi /claude",
];

// A escolha guardada contra o que o servidor oferece, a troca de provedor, de modelo e de esforço, e o rodapé da resposta.
const ANTHROPIC_OPUS = { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } as const;
const STORED_CASES: (StoredModelSelection | null)[] = [
  null,
  { current: ANTHROPIC_OPUS, models: { anthropic: "claude-opus-5-5" } },
  { current: { provider: "openrouter", model: "meta/llama-5", effort: "max" }, models: { openrouter: "meta/llama-5", anthropic: "claude-opus-5-5" } },
  // A OpenAI saiu do ambiente: volta ao padrão do servidor.
  { current: { provider: "openai", model: "gpt-6.2-sol", effort: "low" }, models: { openai: "gpt-6.2-sol" } },
  // Modelo que saiu da lista: vira o padrão do provedor.
  { current: { provider: "anthropic", model: "claude-velho", effort: "low" }, models: { anthropic: "claude-velho" } },
  // O nível pedido segue: quem o ajusta ao modelo é `effectiveSelection`, no envio.
  { current: { provider: "anthropic", model: "claude-opus-5-5", effort: "max" }, models: {} },
  // O Modo rápido e o Ultracode pedidos seguem guardados.
  { current: { provider: "anthropic", model: "claude-opus-5-5", effort: "high", fast: true, ultracode: true }, models: {} },
  // O computador desligou: a escolha fica, e quem diz isso é o pedido (ADR 0107).
  { current: { provider: "machine-00000000-0000-4000-8000-000000000001", model: "bonsai-2-9b", effort: "none" }, models: { anthropic: "claude-opus-5-5" } },
];

/** O nível efetivo (a regra que web e Android repetem): todo pedido contra conjuntos com e sem `none`, com buracos e vazio. */
const ACCEPTED_SETS: ModelEffort[][] = [
  [],
  ["none"],
  ["none", "low", "high"],
  ["low", "medium", "high"],
  ["minimal", "max"],
  ["high", "xhigh", "max"],
  [...MODEL_EFFORTS],
];
const EFFECTIVE_CASES = ACCEPTED_SETS.flatMap((accepted) => MODEL_EFFORTS.map((requested) => [requested, accepted] as const));

/** A escolha como vai no pedido: o nível e as chaves que a conexão tem; fora das opções, como veio. */
const EFFECTIVE_COMPANIES: ModelCompanyDto[] = [{
  id: "anthropic",
  name: "Anthropic",
  models: [{
    id: "anthropic/claude-opus-5-5",
    name: "Claude Opus 5.5",
    connections: [
      { provider: "claude_code", name: "Claude (local)", model: "opus", efforts: ["low", "medium", "high", "xhigh", "max"], fast: true, ultracode: true },
      { provider: "anthropic", name: "Anthropic", model: "claude-opus-5-5", efforts: ["low", "high"], fast: false, ultracode: false },
      { provider: "openrouter", name: "OpenRouter", model: "anthropic/claude-opus-5.5", efforts: ["low", "high"], fast: false, ultracode: false, noDataCollection: true },
    ],
  }],
}];
const EFFECTIVE_SELECTIONS = [
  { provider: "claude_code", model: "opus", effort: "xhigh", fast: true, ultracode: true },
  { provider: "claude_code", model: "opus", effort: "none" },
  { provider: "anthropic", model: "claude-opus-5-5", effort: "max", fast: true, ultracode: true },
  { provider: "openrouter", model: "sumiu", effort: "max", fast: true },
  { provider: "openrouter", model: "anthropic/claude-opus-5.5", effort: "low", noDataCollection: true },
  { provider: "anthropic", model: "claude-opus-5-5", effort: "low", noDataCollection: true },
] as const;


const COMMAND_INPUTS = ["/", "/t", "/tar", "/tarefa", "/tarefa comprar pão", "/N", "/nota", "/notificacoes", "/notif", "/config", "/configuracoes", "/ta", "/criar", "/lista", "/pesq", "/buscar", "/x", "oi", "/Tarefa  ", "/nota    texto\ncom linha", "/ajustar", "/tema", "/avisos", "/tipo"];

const AGENT_ENTRIES = [
  { id: "a", kind: "thought", label: "Pensou", status: "done", summary: "Resumo do pensamento", sections: [{ title: "Raciocínio", text: "Primeiro bloco" }, { title: "Mais", text: "Segundo bloco" }] },
  { id: "b", kind: "tool", label: "Executou um comando", status: "running", summary: "ls /opt/data" },
  { id: "c", kind: "tool", label: "Falhou", status: "failed" },
  { id: "d", kind: "answer", label: "Resposta", status: "done" },
  { id: "e", kind: "tool", label: "Esperando", status: "pending" },
  { id: "f", kind: "thought", label: "Sem texto", status: "running" },
  { id: "g", kind: "routing", label: "Roteou", status: "done" },
  { id: "h", kind: "thought", label: "Pensou de novo", status: "done", sections: [{ title: "x", text: "" }], summary: "só o resumo" },
];

const TRACE_NOW = Date.parse("2026-09-14T14:48:10.000Z");

const TRACE_CASES = [
  agentTrace("done", true),
  agentTrace("running", false),
  { route: "steps", status: "done", fields: [], entries: [{ id: "x", kind: "agent", label: "Agente", status: "done" }] },
  {
    route: "steps",
    status: "running",
    startedAt: "2026-09-14T14:48:00.000Z",
    fields: [],
    entries: [
      { id: "r", kind: "routing", label: "Roteamento", status: "done", startedAt: "2026-09-14T14:48:01.000Z", durationMs: 2000 },
      { id: "m", kind: "message", label: "Comentário", status: "running", startedAt: "2026-09-14T14:48:04.000Z" },
      { id: "q", kind: "request", label: "Pedido", status: "done", startedAt: "2026-09-14T14:47:50.000Z", durationMs: 100 },
      { id: "n", kind: "agent", label: "Sem início", status: "pending" },
    ],
  },
];

/** Os parágrafos que a leitura do markdown trata: o que `remarkAnswer` faz num parágrafo de texto simples. */
const POLISH_TEXTS: { text: string; nextIsList: boolean }[] = [
  { text: "Os passos:", nextIsList: true },
  { text: "Uma decisão antes: me diga qual conta.", nextIsList: false },
  { text: "Abri /opt/data/token.json e vi NOT_AUTHENTICATED lá.", nextIsList: false },
  { text: 'Resultado: diga "um" ou "dois".', nextIsList: false },
  { text: "Muitas palavras antes de chegar aos dois pontos: não é rótulo.", nextIsList: false },
  { text: "Texto simples sem nada.", nextIsList: false },
  { text: "Rótulo longo demais para ser rótulo de uma lista qualquer aqui:", nextIsList: true },
  { text: "Em http://x.com/a/b e CONSTANTE_AQUI.", nextIsList: false },
  { text: "Olá: tudo", nextIsList: false },
  { text: "A:b", nextIsList: false },
];

const WINDOW_CASES = [
  { dayKey: "2026-09-14", startMs: Date.parse("2026-09-14T13:30:00.000Z"), endMs: Date.parse("2026-09-14T16:00:00.000Z"), minutes: 150, endsAtMidnight: false, text: "  marcar um treino " },
  { dayKey: "2026-09-15", startMs: Date.parse("2026-09-15T13:00:00.000Z"), endMs: Date.parse("2026-09-15T13:45:00.000Z"), minutes: 45, endsAtMidnight: false, text: "ler" },
  { dayKey: "2026-09-16", startMs: Date.parse("2026-09-16T20:00:00.000Z"), endMs: Date.parse("2026-09-17T03:00:00.000Z"), minutes: 420, endsAtMidnight: true, text: "descansar" },
  { dayKey: "2026-09-17", startMs: Date.parse("2026-09-17T12:00:00.000Z"), endMs: Date.parse("2026-09-17T14:00:00.000Z"), minutes: 120, endsAtMidnight: false, text: "estudar" },
];

const DURATIONS = [0, 1, 849.6, 850, 999, 1000, 1234, 1250, 9950, 59_999, 60_000, 65_000, 125_400, 3_600_000];

const FAILURE_CODES: ChatFailureCode[] = [
  "invalid_input", "forbidden", "limit_reached", "prompt_injection", "model_key_missing", "model_key_refused", "model_retired", "model_no_credit", "model_no_room", "machine_offline", "machine_failed", "free_limit_reached", "free_step_limit", "free_unavailable", "admin_only_model", "open_run_limit", "conflict", "unavailable", "cancelled", "internal", "connection_lost", "connection_failed", "session_expired",
];

function polish(text: string, nextIsList: boolean) {
  const tree = {
    type: "root",
    children: [
      { type: "paragraph", children: [{ type: "text", value: text }] },
      ...(nextIsList ? [{ type: "list", children: [] }] : []),
    ],
  };
  remarkAnswer()(tree);
  const paragraph = tree.children[0] as { data?: { hProperties?: Record<string, string> }; children?: unknown[] };
  const props = paragraph.data?.hProperties ?? {};
  return {
    label: props["data-label"] === "true",
    choices: props["data-choices"] ? (JSON.parse(props["data-choices"]) as string[]) : [],
    children: paragraph.children,
  };
}

/**
 * O que a linha de status diz de um pedido em andamento (`pendingStepLabel`): o passo do pedido por passos, a ferramenta
 * ou o pensamento do modelo, senão o rótulo do pedido. Só contam as mensagens do pedido em andamento (`m1`).
 */
const STEP = (id: string, label: string, status: string) => ({ id, agent: "task-create", label, status });
const stepsProcess = (steps: ReturnType<typeof STEP>[]): AgentChatMessage =>
  ({ id: "m1-process", role: "process", request: request({ ...queued, status: "running", steps }) }) as AgentChatMessage;
const agentSteps = (id: string, last: "running" | "done"): AgentChatMessage => ({
  id,
  role: "agent-steps",
  running: true,
  steps: [
    { id: "a", kind: "thought", label: "Pensou", status: "done" },
    { id: "b", kind: "tool", label: "Executou um comando", detail: "date", status: last },
  ],
});
const STEP_PENDING: AgentChatPending = { id: "m1", label: "Realizando processos", requestId: FIRST };
const PENDING_STEP_CASES: { messages: AgentChatMessage[]; pending: AgentChatPending }[] = [
  { messages: [{ id: "m1-process", role: "process", request: null }], pending: STEP_PENDING },
  { messages: [stepsProcess([])], pending: STEP_PENDING },
  {
    messages: [stepsProcess([STEP("1", "Criando tarefas", "completed"), STEP("2", "Criando notas", "running"), STEP("3", "Editando tarefas", "queued")])],
    pending: STEP_PENDING,
  },
  { messages: [stepsProcess([STEP("1", "Criando tarefas", "completed"), STEP("3", "Editando tarefas", "queued")])], pending: STEP_PENDING },
  { messages: [stepsProcess([STEP("1", "Criando tarefas", "completed"), STEP("3", "Esperando o agente", "waiting")])], pending: STEP_PENDING },
  { messages: [stepsProcess([STEP("1", "Criando tarefas", "completed")])], pending: STEP_PENDING },
  { messages: [agentSteps("m1-steps", "running")], pending: { id: "m1", label: "Haiku 5.5" } },
  { messages: [agentSteps("m1-steps", "done")], pending: { id: "m1", label: "Haiku 5.5" } },
  { messages: [{ id: "m1-steps", role: "agent-steps", running: true, steps: [] }], pending: { id: "m1", label: "Haiku 5.5" } },
  {
    messages: [
      { id: "m0", role: "user", text: "que horas são?" },
      agentSteps("m0-steps", "done"),
      { ...stepsProcess([STEP("9", "De outro pedido", "running")]), id: "m0-process" },
    ],
    pending: { id: "m1", label: "Haiku 5.5" },
  },
  { messages: [], pending: { id: "m1" } },
];

export function chatFixtures(): Record<string, unknown> {
  return {
    "chat-accepted": { requestId: FIRST },
    "chat-text-limit": { maxLength: CHAT_TEXT_MAX_LENGTH, cutNotice: CHAT_TEXT_CUT_NOTICE },
    "chat-request-queued": queued,
    "chat-request-running": running,
    "chat-request-done": done,
    "chat-request-query": queryDone,
    "chat-request-failed": failed,
    "chat-request-cancelled": cancelled,
    "chat-request-asks-user": asksUser,
    "chat-model-accepted": modelAccepted,
    "chat-model-done": modelDone,
    // A resposta que criou uma tarefa agendada, como chega pelo acompanhamento (o cartão com "Ativar").
    "chat-model-done-scheduled": requestSchema.parse({ ...modelDone, scheduledTasks: [{ id: "routine-diaria", name: "Resumo dos e-mails", awaitingActivation: true }] }),
    "chat-model-options": modelOptions,
    "chat-model-options-claude": modelOptionsWithClaude,
    "chat-model-options-claude-default": modelOptionsClaudeDefault,
    "chat-model-options-claude-haiku": modelOptionsClaudeHaiku,
    "chat-model-options-unavailable-default": modelOptionsUnavailableDefault,
    "chat-model-options-extra-provider": modelOptionsExtraProvider,
    "chat-claude-accepted": claudeAccepted,
    "chat-claude-done": claudeDone,
    "chat-claude-commands": claudeCommands,
    "chat-person-commands": personCommands,
    "chat-app-commands": { commands: APP_CHAT_COMMANDS, themes: CHAT_THEME_OPTIONS },
    "chat-request-list": listed,
    "chat-request-list-with-first": listedWithFirst,
    "chat-functions": {
      answerChoices: CHOICE_TEXTS.map((text) => ({ args: [text], result: answerChoices(text) })),
      choiceLabel: CHOICE_LABELS.map((text) => ({ args: [text], result: choiceLabel(text) })),
      shortUrl: URLS.map((href) => ({ args: [href], result: shortUrl(href) })),
      parseChatCommand: CHAT_COMMANDS.map((text) => ({ args: [text], result: parseChatCommand(text) })),
      parseCommand: COMMAND_INPUTS.map((input) => {
        const query = parseCommand(input);
        return { args: [input], result: query ? { slugs: query.matches.map((match) => match.slug), argument: query.argument } : null };
      }),
      agentChatStepsOf: [{ args: [AGENT_ENTRIES], result: agentChatStepsOf(AGENT_ENTRIES as never) }, { args: [[]], result: [] }],
      traceDuration: DURATIONS.map((ms) => ({ args: [ms], result: traceDuration(ms) })),
      timelineBars: TRACE_CASES.map((trace) => {
        const { bars, totalMs } = timelineBars(trace as never, TRACE_NOW);
        return {
          args: [trace, TRACE_NOW],
          result: { totalMs, bars: bars.map((bar) => ({ id: bar.entry.id, lane: bar.lane, left: bar.left, width: bar.width })) },
        };
      }),
      polishParagraph: POLISH_TEXTS.map((input) => ({ args: [input.text, input.nextIsList], result: polish(input.text, input.nextIsList) })),
      messageWithWindow: ["/tdd escreva um teste", "  /TDD   dois\nitens ", "/compact", "/xyz oi", "/etc/hosts oi", "ler"].map((text) => {
        const { text: _text, ...window } = WINDOW_CASES[1] as (typeof WINDOW_CASES)[number];
        return { args: [window, text], result: messageWithWindow(window, text) };
      }),
      requestWithWindow: WINDOW_CASES.map(({ text, ...window }) => ({ args: [window, text], result: requestWithWindow(window, text) })),
      entityRows: [...done.entities, ...CUSTOM_RECORDS].map((entity) => {
        const ref = requestEntityRef(entity as never);
        return { args: [entity], result: { ...ref, text: entityChangeLabel(ref) } };
      }),
      effectiveEffort: EFFECTIVE_CASES.map(([requested, accepted]) => ({ args: [requested, accepted], result: effectiveEffort(requested, accepted) })),
      effectiveSelection: EFFECTIVE_SELECTIONS.map((selection) => ({
        args: [selection, EFFECTIVE_COMPANIES],
        result: effectiveSelection(selection, EFFECTIVE_COMPANIES),
      })),
      resolveSelection: STORED_CASES.map((stored) => ({ args: [modelOptions, stored], result: resolveSelection(modelOptions, stored) })),
      withProvider: (["anthropic", "openrouter", "openai"] as const).flatMap((provider) =>
        STORED_CASES.slice(1, 3).map((stored) => ({ args: [modelOptions, stored, provider], result: withProvider(modelOptions, stored as StoredModelSelection, provider) }))),
      modelName: [
        { args: [modelOptions, MODEL_SELECTION], result: modelName(modelOptions, MODEL_SELECTION) },
        { args: [modelOptions, { provider: "anthropic", model: "desconhecido" }], result: modelName(modelOptions, { provider: "anthropic", model: "desconhecido" }) },
        { args: [null, MODEL_SELECTION], result: modelName(null, MODEL_SELECTION) },
      ],
      // Fora da lista, o id de um provedor do catálogo dá para ler; o de uma API personalizada (ADR 0098), não.
      providerName: [modelOptions, null].flatMap((options) =>
        ["openrouter", "desconhecido", "custom-modelos-0123456789ab", "machine-00000000-0000-4000-8000-000000000001"].map((provider) => ({ args: [options, provider], result: providerName(options, provider) }))),
      // O app usa o padrao da pessoa (`unavailableDefault`) quando o servidor o manda, como `getModelOptions` do web.
      effectiveDefault: [modelOptions, modelOptionsUnavailableDefault, modelOptionsExtraProvider].map((options) => ({ args: [options], result: options.unavailableDefault ?? options.default })),
      defaultSelectionState: [modelOptions, modelOptionsUnavailableDefault, modelOptionsExtraProvider].map((options) => {
        const effective = options.unavailableDefault ? { ...options, default: options.unavailableDefault } : options;
        return { args: [effective], result: defaultSelectionState(effective) };
      }),
      providerOffText: (["anthropic", "openai", "openrouter", "claude_code", "groq"] as const).map((provider) => ({ args: [provider], result: providerOffText(provider) })),
      // Os comandos do Claude Code sao os de `chat-claude-commands`; o resultado e o nome de cada um, na ordem.
      parseClaudeCommand: CLAUDE_COMMAND_INPUTS.map((input) => ({ args: [input], result: parseClaudeCommand(input, claudeCommands.commands).map((command) => command.name) })),
      isWholeClaudeCommand: claudeCommands.commands.flatMap((command) =>
        WHOLE_INPUTS.map((input) => ({ args: [input, command.name], result: isWholeClaudeCommand(input, command) }))),
      // A lista da barra "/", com e sem o Claude Code: os do app são os de quem entrou fora do modo modelo.
      commandItems: [false, true].flatMap((claude) => LIST_INPUTS.map((input) => {
        const sources = {
          app: appCommandsFor({ signedIn: true, modelMode: false }), person: personCommands.commands, claude: claude ? claudeCommands.commands : [], projects: COMMAND_PROJECTS,
        };
        return { args: [input, claude], result: commandItems(input, sources).map((item) => commandRow(input, item)) };
      })),
      appCommandsFor: [[true, false], [true, true], [false, false], [false, true]].map(([signedIn = false, modelMode = false]) => ({
        args: [signedIn, modelMode], result: appCommandsFor({ signedIn, modelMode }).map((command) => command.id),
      })),
      personCommandsFor: (["agents", "model", "claude"] as const).map((reader) => ({ args: [reader], result: personCommandsFor(personCommands.commands, reader).map((command) => command.name) })),
      commandOwnersText: ["/tdd oi", " /tdd oi", "/code-review", "/research o pi", "/compact", "/GMAIL lista", "/xyz oi", "tdd"].map((input) => {
        const command = personCommandOf(input, personCommands.commands);
        return { args: [input], result: command ? commandOwnersText(command.agents) : null };
      }),
      failureText: FAILURE_CODES.map((code) => ({ args: [code], result: agentFailureText(code) })),
      pendingStepLabel: PENDING_STEP_CASES.map(({ messages, pending }) => ({ args: [messages, pending], result: pendingStepLabel(messages, pending) })),
    },
  };
}

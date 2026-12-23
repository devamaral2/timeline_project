import { http, HttpResponse } from "msw";

// Respostas fixas dos servicos de IA que o chat usa, para o e2e sem rede e sem aleatoriedade. Carregado pelos processos
// API/Auth/worker (via `external-mocks.mjs`); o navegador nunca chega a eles.
//
// O que acontece quando uma mensagem sai do chat do web (desde o corte da S22b, #352): a API abre um turno `chat-turn` no
// `agents.db` e o WORKER o roda. Quem chama os servicos de IA e ele:
//   1. A roteadora (o modelo barato na nuvem, no mesmo endpoint de chat completions, com a resposta presa a uma lista):
//      responde `conversa`, e o turno cai no agente geral. As palavras `rota-consulta`, `rota-registro`, `rota-config`,
//      `rota-pergunta`, `rota-sensivel` e `rota-fora` escolhem outra resposta (ver `ROUTE_WORDS`). O caminho rapido do banco pede o mesmo
//      modelo com um esquema (`json_schema.name` = `campos`), e aqui a resposta e sempre `outro`: segue o agente do destino.
//   2. O agente: o provedor `openrouter` do pi-ai chama o endpoint de chat completions abaixo, com `stream: true` e `tools`. O
//      modelo pode ser o do ambiente (`AGENT_MODEL`) ou o que o chat do web escolhe (o padrao das opcoes, outro modelo do
//      catalogo `openrouter`): o mock responde a qualquer modelo desse endpoint pelo mesmo roteiro. O roteiro de cada pedido
//      sai de AGENT_SCRIPTS (abaixo): casa pelo texto da pessoa (no chat, o da mensagem atual; numa execucao, o prompt) e cada rodada do modelo e um passo do
//      roteiro, escolhido pelo numero de mensagens do assistente que ja estao no pedido. Veja "COMO ROTEIRIZAR".
//
// FALHA: uma mensagem com a palavra FAILURE_WORD faz o modelo falhar sempre (HTTP 400), e a execucao termina `failed`.
// FALHA SO NA PRIMEIRA EXECUCAO: uma mensagem com FAILURE_ONCE_WORD falha nas primeiras chamadas desse texto e responde
// normalmente depois (cenario de "Tentar de novo"): a execucao tem `FAILURE_ONCE_CALLS` tentativas (as do job, 3) e todas
// falham, entao o pedido seguinte com o mesmo texto ja encontra o modelo bom. A contagem e por texto de mensagem e vive no
// processo do worker durante a execucao inteira: use um texto diferente em cada cenario que dependa dela.

/** A palavra que, escrita na mensagem, faz o modelo simulado falhar. */
export const FAILURE_WORD = "simularfalha";
/** A palavra que faz so a primeira execucao de cada texto falhar; a nova tentativa do mesmo texto da certo. */
export const FAILURE_ONCE_WORD = "falhaprimeiro";
export const FAILURE_ERROR = "Falha simulada do modelo.";

/** Quantas chamadas seguidas ao modelo falham para um texto com FAILURE_ONCE_WORD: as tentativas do job do turno (3). */
export const FAILURE_ONCE_CALLS = 3;

/** O modelo que o worker usa no e2e: tem de existir no catalogo `openrouter` do pi-ai (a resolucao confere). */
export const AGENT_PROVIDER = "openrouter";
export const AGENT_MODEL = "openai/gpt-4o-mini";

/** O modelo e o total do uso gratis do e2e (spec #436): `global-setup.ts` os poe em `FREE_MODEL` e `FREE_REQUEST_LIMIT`. */
export const FREE_MODEL = "~deepseek/deepseek-flash-latest";
export const FREE_REQUEST_LIMIT = 2;

/** A pergunta que a roteadora faz para um pedido com `rota-pergunta` (spec #509): a primeira opcao vai ao primeiro agente. */
export const ROUTER_QUESTION = "O que você quer fazer com a viagem?";
export const ROUTER_OPTIONS = [
  { texto: "Pesquisar voos e hotéis", quem: "agente_1" },
  { texto: "Pensar no roteiro comigo", quem: "conversa" },
];

/** A resposta do agente quando nenhum roteiro casa com o pedido. */
export const AGENT_DEFAULT_ANSWER = "Resposta simulada do agente.";

/**
 * COMO ROTEIRIZAR O MODELO DO AGENTE. Um roteiro e `{ match, steps }`: `match` e testado contra o texto da pessoa
 * (o prompt da execucao, ou a mensagem atual de um chat); o primeiro roteiro que casa vence e, sem
 * nenhum, o agente responde AGENT_DEFAULT_ANSWER. `steps[n]` e a resposta do modelo na rodada `n` (n = quantas mensagens do
 * assistente o pedido ja carrega: 0 na primeira chamada, 1 depois da primeira rodada de ferramentas...); passada a ultima, o
 * agente responde AGENT_DEFAULT_ANSWER. Cada passo aceita:
 *   text       texto da resposta;
 *   chunks     o texto em pedacos, um por mensagem do stream, `chunkDelayMs` entre eles (para ver o texto chegar ao vivo);
 *   toolCalls  [{ id?, name, arguments }]: o modelo pede ferramentas (a rodada fecha com `finish_reason: "tool_calls"`);
 *   delayMs    espera antes de responder (a execucao fica a vista em `running`);
 *   hold       true: a resposta nunca chega; o pedido so acaba quando o worker o aborta (cancelamento, fim do lease);
 *   status     codigo HTTP de falha (corpo `{ error: { message } }`); 4xx nao e repetido pelo SDK, 5xx e 429 sao;
 *   error      a mensagem da falha (padrao FAILURE_ERROR).
 * `text`, `chunks` e os `arguments` das ferramentas podem ser funcoes `(prompt) => valor`, para o resultado carregar o carimbo
 * unico do prompt do cenario (cada cenario cria dados proprios, e os cenarios rodam em paralelo).
 * Um prompt com FAILURE_WORD falha sempre, sem roteiro. Para um fluxo novo, acrescente um item aqui e escreva o prompt do
 * cenario de modo que so ele case (um carimbo unico no texto, como o `Date.now()` do prompt).
 */
export const AGENT_SCRIPTS = [
  // O teste de fumaca do worker: a execucao pede uma tarefa e depois confirma.
  {
    match: /fumaca-worker-tarefa/,
    steps: [
      { toolCalls: [{ id: "call_fumaca_1", name: "create_task", arguments: { name: "Tarefa criada pelo agente (fumaca)" } }] },
      { text: "Pronto: criei a tarefa." },
    ],
  },
  // Cancelamento: o modelo nunca responde, a execucao so acaba quando o worker a aborta.
  { match: /agente-trava/, steps: [{ hold: true }] },
  // Acompanhar ao vivo: a tela abre com a execucao em andamento, a ferramenta roda e o texto chega em dois pedacos, longe o
  // bastante um do outro para o cenario recarregar a pagina no meio. O worker so grava o rascunho do texto a cada 400
  // caracteres (`deltaFlushChars`): os dois primeiros pedacos passam disso e aparecem ao vivo (um antes e o outro depois
  // do recarregamento), o terceiro e curto e so chega na mensagem final. 6 s entre eles.
  {
    match: /agente-ao-vivo/,
    steps: [
      { delayMs: 3000, toolCalls: [{ id: "call_vivo_1", name: "create_task", arguments: (prompt) => ({ name: `Tarefa do plano ${stampOf(prompt)}` }) }] },
      {
        chunks: ["Segunda e terça: " + "revisar o orçamento. ".repeat(20), "Quarta e quinta: " + "fechar as contas. ".repeat(24), "Fim do plano."],
        chunkDelayMs: 6000,
      },
    ],
  },
  // Registros criados: uma tarefa e um artefato, ligados a execucao pela capability de dominio do worker.
  {
    match: /agente-cria-registros/,
    steps: [
      {
        // A tela abre antes e mostra que ainda nao ha registro; eles aparecem quando a ferramenta termina.
        delayMs: 5000,
        toolCalls: [
          { id: "call_reg_1", name: "create_task", arguments: (prompt) => ({ name: `Tarefa do agente ${stampOf(prompt)}` }) },
          { id: "call_reg_2", name: "create_artifact", arguments: (prompt) => ({ name: `Artefato do agente ${stampOf(prompt)}`, body: "Texto escrito pelo agente." }) },
        ],
      },
      { text: "Criei a tarefa e o artefato." },
    ],
  },
  // A tela de execucoes e o fim do fluxo: responde de uma vez.
  { match: /agente-rapido/, steps: [{ text: "Feito." }] },
  // Fala (`voice`) e geracao de nutrientes (`food-generation`): a chamada estruturada do runtime e uma chamada da ferramenta unica
  // que ele oferece (`task_command`, `food_items`), com os argumentos no formato do schema do pacote de voz.
  {
    match: /voz-http-tarefa/,
    steps: [
      {
        toolCalls: [
          {
            id: "call_voz_1",
            name: "task_command",
            arguments: {
              type: "common", routineName: "Estudar pelo mock", foodInputText: "", sleepHours: null, sleepScore: null,
              workoutKind: "free", workoutDurationMinutes: null, workoutCalories: null, workoutDistanceKm: null,
              startTimeOfDay: "", startOffsetMinutes: -15, durationMinutes: 30, endTimeOfDay: "", placeName: "",
            },
          },
        ],
      },
    ],
  },
  {
    match: /alimento-http-arroz/,
    steps: [
      {
        toolCalls: [
          {
            id: "call_ali_1",
            name: "food_items",
            arguments: {
              items: [
                {
                  food: "Arroz branco", portion: "4 colheres", approximateWeightGrams: 100, caloriesKcal: 130,
                  macronutrients: { carbohydratesGrams: 28, proteinsGrams: 2.5, totalFatGrams: 0.3, fiberGrams: 0.4 },
                },
              ],
              recipe: { source: "model", servings: 1, prepTimeMinutes: 20, ingredients: [{ name: "Arroz", quantity: "100 g" }], steps: ["Cozinhe o arroz."] },
            },
          },
        ],
      },
    ],
  },
  // O chat do web (specs `chat-*.e2e.spec.ts`): o agente geral responde a pergunta depois de consultar as tarefas, e a
  // resposta demora o bastante para a linha de status mostrar o passo em andamento.
  {
    match: /Qual é o meu treino de hoje/,
    steps: [
      { toolCalls: [{ id: "call_treino_1", name: "list_tasks", arguments: {} }] },
      { delayMs: 5000, text: "Seu treino de hoje é corrida leve de 30 minutos." },
    ],
  },
  // O agendamento pelo chat: sem horario o agente pergunta; com o horario ele cria a tarefa agendada (ferramenta
  // `create_scheduled_task` do worker) e repete a regra que a ferramenta devolveu.
  { match: /resuma meus e-mails/i, steps: [{ text: "A que horas devo fazer isso?" }] },
  {
    match: /^às 7h/,
    steps: [
      {
        toolCalls: [
          {
            id: "call_agenda_1",
            name: "create_scheduled_task",
            arguments: {
              name: "Resumo dos e-mails", instruction: "Resuma meus e-mails.", mode: "repeat", frequency: "weekly",
              weekdays: ["mon", "tue", "wed", "thu", "fri"], time: "07:00",
            },
          },
        ],
      },
      { text: "Criei a tarefa agendada “Resumo dos e-mails”.\nRegra: Dias úteis · 07:00\nPróxima execução: na próxima segunda a sexta, às 07:00." },
    ],
  },
];

/** O carimbo (so digitos) que o prompt do cenario carrega no fim, para os nomes dos dados criados serem so do cenario. */
const stampOf = (prompt) => /(\d{6,})\s*$/.exec(prompt)?.[1] ?? "";
const resolved = (value, prompt) => (typeof value === "function" ? value(prompt) : value);

// No chat, o worker manda numa mensagem so as trocas anteriores, a linha `Now:` e o texto da pessoa (`agentMessage`, em
// `chat-turn/route.ts`). O roteiro casa com o texto da pessoa: com o resto, a conversa anterior casaria no lugar dele e o
// `Now:` faria cada nova tentativa parecer um pedido diferente.
const BEFORE_CHAT_TEXT = /^(?:# Conversa anterior\n[\s\S]*\n\n)?Now: [^\n]*, time zone [^\n]*\.\n+/;

function firstUserText(messages) {
  const content = messages.find((message) => message.role === "user")?.content;
  const text = Array.isArray(content) ? content.map((part) => part?.text ?? "").join("") : typeof content === "string" ? content : "";
  return text.replace(BEFORE_CHAT_TEXT, "");
}

/** O titulo que o modelo simulado da a toda conversa (a chamada estruturada `chat_title` do worker). */
export const CHAT_TITLE_ANSWER = "Titulo simulado";

/** texto da mensagem -> quantas chamadas ao modelo ja chegaram com ele (so para FAILURE_ONCE_WORD). */
const onceFailures = new Map();

const agentStep = (body) => {
  const prompt = firstUserText(body.messages ?? []);
  if (prompt.includes(FAILURE_WORD)) return { status: 400, error: FAILURE_ERROR };
  // O titulo da conversa nao conta: so as chamadas do pedido gastam as falhas do texto.
  if (prompt.includes(FAILURE_ONCE_WORD) && !(body.tools ?? []).some((tool) => tool?.function?.name === "chat_title")) {
    const calls = (onceFailures.get(prompt) ?? 0) + 1;
    onceFailures.set(prompt, calls);
    if (calls <= FAILURE_ONCE_CALLS) return { status: 400, error: FAILURE_ERROR };
  }
  // O titulo da conversa: uma chamada com a ferramenta `chat_title` e a unica que o roteiro do pedido nao responde.
  if ((body.tools ?? []).some((tool) => tool?.function?.name === "chat_title")) {
    return { toolCalls: [{ id: "call_title", name: "chat_title", arguments: { title: CHAT_TITLE_ANSWER } }] };
  }
  const script = AGENT_SCRIPTS.find((candidate) => candidate.match.test(prompt));
  const round = (body.messages ?? []).filter((message) => message.role === "assistant").length;
  const step = script?.steps[round] ?? { text: AGENT_DEFAULT_ANSWER };
  // Os campos que dependem do prompt ja saem resolvidos.
  return {
    ...step,
    text: resolved(step.text, prompt),
    chunks: resolved(step.chunks, prompt),
    toolCalls: step.toolCalls?.map((call) => ({ ...call, arguments: resolved(call.arguments, prompt) })),
  };
};

const USAGE = { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 };

function completionId() {
  counter += 1;
  return `chatcmpl-e2e-${counter}`;
}

function toolCallsOf(step) {
  return (step.toolCalls ?? []).map((call, index) => ({
    index,
    id: call.id ?? `call_e2e_${counter}_${index}`,
    type: "function",
    function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
  }));
}

/** Corpo sem stream: o que o SDK da OpenAI entrega a quem chama sem `stream: true`. */
function agentCompletion(step) {
  const toolCalls = toolCallsOf(step);
  return {
    id: completionId(),
    object: "chat.completion",
    created: 0,
    model: AGENT_MODEL,
    choices: [
      {
        index: 0,
        finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop",
        message: {
          role: "assistant",
          content: step.chunks?.join("") ?? step.text ?? null,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls.map(({ index: _index, ...call }) => call) } : {}),
        },
      },
    ],
    usage: USAGE,
  };
}

/** O stream SSE de chat completions: deltas, o `finish_reason`, o `usage` (`stream_options.include_usage`) e `[DONE]`. */
function agentCompletionStream(step, signal) {
  const id = completionId();
  const toolCalls = toolCallsOf(step);
  const frame = (choices, extra = {}) => ({ id, object: "chat.completion.chunk", created: 0, model: AGENT_MODEL, choices, ...extra });
  const encoder = new TextEncoder();
  const pieces = step.chunks ?? (step.text ? [step.text] : []);
  return new ReadableStream({
    async start(controller) {
      const send = (item) => controller.enqueue(encoder.encode(`data: ${typeof item === "string" ? item : JSON.stringify(item)}\n\n`));
      send(frame([{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }]));
      for (const [position, piece] of pieces.entries()) {
        if (position > 0 && step.chunkDelayMs) await sleep(step.chunkDelayMs, signal);
        if (signal?.aborted) return controller.close();
        send(frame([{ index: 0, delta: { content: piece }, finish_reason: null }]));
      }
      for (const call of toolCalls) {
        // O id e o nome vao no primeiro pedaco da chamada e os argumentos vem fatiados, como os provedores de verdade fazem.
        const { arguments: args, name } = call.function;
        const half = Math.ceil(args.length / 2);
        send(frame([{ index: 0, delta: { tool_calls: [{ index: call.index, id: call.id, type: "function", function: { name, arguments: args.slice(0, half) } }] }, finish_reason: null }]));
        send(frame([{ index: 0, delta: { tool_calls: [{ index: call.index, function: { arguments: args.slice(half) } }] }, finish_reason: null }]));
      }
      send(frame([{ index: 0, delta: {}, finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop" }]));
      send(frame([], { usage: USAGE }));
      send("[DONE]");
      controller.close();
    },
  });
}

async function agentCompletionResponse(body, signal) {
  const step = agentStep(body);
  if (step.hold) {
    await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    return new HttpResponse(null, { status: 499 });
  }
  if (step.delayMs) await sleep(step.delayMs, signal);
  if (step.status) {
    return HttpResponse.json({ error: { message: step.error ?? FAILURE_ERROR, type: "invalid_request_error" } }, { status: step.status });
  }
  if (body.stream) {
    return new HttpResponse(agentCompletionStream(step, signal), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
  }
  return HttpResponse.json(agentCompletion(step));
}

const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
// ROTEAMENTO DO TURNO DE CONVERSA (worker, `chat-turn`): a palavra no pedido escolhe o rotulo da roteadora.
// `rota-consulta`, `rota-registro` e `rota-config` escolhem o destino; `rota-sensivel` responde SENSIVEL (o turno falha
// com `sensitive_data`); `rota-fora` faz a roteadora responder 503. Sem palavra, `conversa` (o agente geral, como Conversa).
const ROUTE_WORDS = [
  { word: /rota-consulta/i, label: "consulta" },
  { word: /rota-registro/i, label: "registro" },
  { word: /rota-config/i, label: "config" },
  { word: /rota-sensivel/i, label: "SENSIVEL" },
  { word: /rota-pergunta/i, label: "perguntar" },
];
const ROUTER_DOWN_WORD = /rota-fora/i;
let counter = 0;

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });

/** A roteadora e a conferencia do que entra de fora usam a mesma porta: so a roteadora tem `consulta` na lista de respostas. */
function choiceResponse(body) {
  const choices = body.response_format.json_schema.schema.properties.answer.enum;
  if (!choices.includes("consulta")) return HttpResponse.json(agentCompletion({ text: JSON.stringify({ answer: "não" }) }));
  const content = body.messages.find((message) => message.role === "user")?.content ?? "";
  // So o pedido de agora: o contexto traz o anterior, com a palavra dele.
  const user = content.slice(Math.max(content.lastIndexOf("<pedido>"), 0));
  if (ROUTER_DOWN_WORD.test(user)) return HttpResponse.json({ error: { message: "indisponivel" } }, { status: 503 });
  const label = ROUTE_WORDS.find(({ word }) => word.test(user))?.label ?? "conversa";
  return HttpResponse.json(agentCompletion({ text: JSON.stringify({ answer: label }) }));
}

/** O caminho rapido do banco: o comando `outro`, com os demais campos do esquema em `null`. No mesmo formato preso, a pergunta da roteadora. */
function commandResponse(body) {
  const { required } = body.response_format.json_schema.schema;
  if (required.includes("pergunta")) return HttpResponse.json(agentCompletion({ text: JSON.stringify({ pergunta: ROUTER_QUESTION, opcoes: ROUTER_OPTIONS }) }));
  const fields = Object.fromEntries(required.map((key) => [key, key === "op" || key === "consulta" ? "outro" : null]));
  return HttpResponse.json(agentCompletion({ text: JSON.stringify(fields) }));
}

export const modelMockHandlers = () => [
  // Qualquer modelo do endpoint e o agente: o do ambiente (`AGENT_MODEL`) ou o que o chat do web escolhe. A roteadora e a
  // conferencia e o caminho rapido (worker, `free-model`) usam o mesmo endereco e se reconhecem pelo formato preso da resposta.
  http.post(OPENROUTER_ENDPOINT, async ({ request }) => {
    const body = await request.json();
    if (body.response_format?.json_schema?.name === "resposta") return choiceResponse(body);
    if (body.response_format?.json_schema?.name === "campos") return commandResponse(body);
    return agentCompletionResponse(body, request.signal);
  }),
];

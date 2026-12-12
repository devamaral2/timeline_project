import { http, HttpResponse } from "msw";

// Respostas fixas dos servicos de IA que o chat usa, para o e2e sem rede e sem aleatoriedade. Carregado so pelos
// processos API/Auth (via `external-mocks.mjs`); o navegador nunca chega a eles.
//
// O que a API chama quando uma mensagem sai do chat do web (sem `/hermes`):
//   1. JEV de entrada (POST api.typesafe.ai/v1/systemone): aqui responde `no` a todas as perguntas, e o pedido
//      cai na rota do Hermes ("tarefa de agente").
//   2. Hermes (HERMES_URL, `AI_AUTOMATION=on` em `global-setup.ts`): POST /v1/runs cria a execucao e
//      GET /v1/runs/{id}/events devolve o stream SSE que vira o passo atual e a resposta final do chat.
// O provedor OpenRouter (modelo fixo dos agentes por passos, modo modelo) nao e chamado por essa rota: so o agente
// de agendamento e simulado. Outro cenario que passe pelo JEV com `query`/`write`/`config` acrescenta o dele.
// AGENDAMENTO: uma mensagem com SCHEDULE_PHRASE recebe `yes` do JEV so na pergunta `schedule`; o agente simulado so
// devolve o horario quando "às 7h" aparece na conversa (sem ele, o assistente pergunta).
//
// AGENTE (worker de verdade, `apps/worker/dist/main.js`): o provedor `openrouter` do pi-ai chama o MESMO endpoint de chat
// completions acima, com o modelo `AGENT_MODEL` (`AGENT_LLM_MODEL` do worker em `global-setup.ts`), `stream: true` e `tools`.
// O mesmo handler tambem responde sem `stream` (corpo unico). O roteiro de cada pedido sai de AGENT_SCRIPTS (abaixo): casa
// pela PRIMEIRA mensagem da pessoa na conversa e cada rodada do modelo e um passo do roteiro, escolhido pelo numero de
// mensagens do assistente que ja estao no pedido. Veja "COMO ROTEIRIZAR" perto de AGENT_SCRIPTS.
//
// FALHA: uma mensagem com a palavra FAILURE_WORD faz a execucao do Hermes terminar em `run.failed`, sempre.
// FALHA SO NA PRIMEIRA VEZ: uma mensagem com FAILURE_ONCE_WORD falha na primeira vez que esse texto chega e responde
// normalmente nas seguintes (cenario de "Tentar de novo"). A contagem e por texto de mensagem e vive no processo da
// API durante a execucao inteira: use um texto diferente em cada cenario que dependa dela.
// MAIS RESPOSTAS: acrescente um item a REPLIES (o primeiro cujo `match` casa com a mensagem vence; a ultima entrada
// e a padrao). Mais modos de falha: um novo `if` em `POST /v1/runs` (por exemplo `503` para a fila tentar de novo)
// ou um novo evento de falha em `eventsFor`.

/** A palavra que, escrita na mensagem, faz o modelo simulado falhar. */
export const FAILURE_WORD = "simularfalha";
/** A palavra que faz so a primeira execucao de cada texto falhar; a nova tentativa do mesmo texto da certo. */
export const FAILURE_ONCE_WORD = "falhaprimeiro";
export const FAILURE_ERROR = "Falha simulada do modelo.";

/** Quanto o passo em andamento fica a vista antes de a resposta chegar (o chat consulta o pedido a cada 1 s). */
export const STEP_HOLD_MS = 4000;

/** Cada resposta: o passo (ferramenta do Hermes) que o chat mostra enquanto trabalha e o texto final. */
export const REPLIES = [
  {
    match: /treino/i,
    tool: "web_search",
    preview: "treino de hoje",
    answer: "Seu treino de hoje é corrida leve de 30 minutos.",
  },
  {
    match: /./s,
    tool: "web_search",
    preview: "pesquisa simulada",
    answer: "Resposta simulada do Hermes.",
  },
];


/** O modelo que o worker usa no e2e: tem de existir no catalogo `openrouter` do pi-ai (a resolucao confere). */
export const AGENT_PROVIDER = "openrouter";
export const AGENT_MODEL = "openai/gpt-4o-mini";

/** A resposta do agente quando nenhum roteiro casa com o pedido. */
export const AGENT_DEFAULT_ANSWER = "Resposta simulada do agente.";

/**
 * COMO ROTEIRIZAR O MODELO DO AGENTE. Um roteiro e `{ match, steps }`: `match` e testado contra o texto da primeira mensagem
 * da pessoa na conversa (o prompt da execucao, ou o primeiro turno de um chat); o primeiro roteiro que casa vence e, sem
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
];

/** O carimbo (so digitos) que o prompt do cenario carrega no fim, para os nomes dos dados criados serem so do cenario. */
const stampOf = (prompt) => /(\d{6,})\s*$/.exec(prompt)?.[1] ?? "";
const resolved = (value, prompt) => (typeof value === "function" ? value(prompt) : value);

function firstUserText(messages) {
  const first = messages.find((message) => message.role === "user");
  if (typeof first?.content === "string") return first.content;
  if (Array.isArray(first?.content)) return first.content.map((part) => part?.text ?? "").join("");
  return "";
}

/** O titulo que o modelo simulado da a toda conversa (a chamada estruturada `chat_title` do worker). */
export const CHAT_TITLE_ANSWER = "Titulo simulado";

const agentStep = (body) => {
  const prompt = firstUserText(body.messages ?? []);
  if (prompt.includes(FAILURE_WORD)) return { status: 400, error: FAILURE_ERROR };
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

const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const SCHEDULE_PHRASE = /resuma meus e-mails/i;
// ROTEAMENTO DO TURNO DE CONVERSA (worker, `chat-turn`): a palavra no pedido escolhe a resposta do JEV. `jev-query`,
// `jev-write` e `jev-config` respondem `yes` so naquela pergunta; `jev-incerto` junto faz esse `yes` vir incerto;
// `jev-fora` faz o JEV responder 503. Sem palavra, todas `no` (o pedido vai ao agente geral).
const JEV_ROUTE_WORDS = [
  { word: /jev-query/i, route: "query" },
  { word: /jev-write/i, route: "write" },
  { word: /jev-config/i, route: "config" },
];
const JEV_UNCERTAIN_WORD = /jev-incerto/i;
const JEV_DOWN_WORD = /jev-fora/i;
const hermesOrigin = () => new URL(process.env.HERMES_URL ?? "http://hermes.e2e.test").origin;

/** run_id -> { message, attempt } da execucao. */
const runs = new Map();
let counter = 0;

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });

function eventsFor(message, attempt) {
  if (message.includes(FAILURE_WORD) || (message.includes(FAILURE_ONCE_WORD) && attempt === 1)) {
    return [{ after: 300, event: { event: "run.failed", error: FAILURE_ERROR } }];
  }
  const reply = REPLIES.find((candidate) => candidate.match.test(message)) ?? REPLIES.at(-1);
  return [
    { after: 100, event: { event: "tool.started", tool: reply.tool, preview: reply.preview, tool_call_id: "call_1" } },
    { after: STEP_HOLD_MS, event: { event: "tool.completed", tool: reply.tool, duration: 1, error: false, tool_call_id: "call_1" } },
    { after: 100, event: { event: "run.completed", output: reply.answer } },
  ];
}

function sseStream(events, signal) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      for (const { after, event } of events) {
        await sleep(after, signal);
        if (signal?.aborted) break;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      }
      controller.close();
    },
  });
}

export const modelMockHandlers = () => [
  http.post(JEV_ENDPOINT, async ({ request }) => {
    const { state, questions = {} } = await request.json();
    const message = String(state?.message ?? "");
    // JEV fora do ar: o roteamento cai no agente geral (`reason: jev_provider`).
    if (JEV_DOWN_WORD.test(message)) return HttpResponse.json({ error: "indisponivel" }, { status: 503 });
    const scheduling = SCHEDULE_PHRASE.test(message);
    const uncertain = JEV_UNCERTAIN_WORD.test(message);
    const routed = JEV_ROUTE_WORDS.find(({ word }) => word.test(message))?.route;
    const answers = Object.fromEntries(
      Object.keys(questions).map((name) => {
        const choice = (scheduling && name === "schedule") || name === routed ? "yes" : "no";
        // Incerto: o `yes` do destino vem com probabilidade 0,6, abaixo do minimo (0,85): a decisao cai no agente geral.
        const probability = uncertain && name === routed ? 0.6 : 1;
        return [name, { type: "choice", choice, confidence: probability, probabilities: { [choice]: probability } }];
      }),
    );
    return HttpResponse.json({ model: "jev-e2e", answers });
  }),
  http.post(OPENROUTER_ENDPOINT, async ({ request }) => {
    const body = await request.json();
    // O agente do worker (modelo AGENT_MODEL, com ferramentas e stream) tem o roteiro proprio; o resto e o caminho antigo.
    if (body.model === AGENT_MODEL) return agentCompletionResponse(body, request.signal);
    const { messages = [], response_format: format } = body;
    // Qualquer outra chamada (o titulo da conversa) falha, e o app segue como quando nao ha modelo.
    if (format?.json_schema?.name !== "schedule") return new HttpResponse(null, { status: 400 });
    const schedule = {
      isSchedule: true,
      name: "Resumo dos e-mails",
      instruction: "Resuma meus e-mails.",
      mode: "repeat",
      frequency: "weekly",
      weekdays: ["mon", "tue", "wed", "thu", "fri"],
      time: String(messages.at(-1)?.content ?? "").includes("às 7h") ? "07:00" : null,
    };
    return HttpResponse.json({ choices: [{ message: { content: JSON.stringify(schedule) } }] });
  }),
  http.post(`${hermesOrigin()}/v1/runs`, async ({ request }) => {
    const { input } = await request.json();
    counter += 1;
    const runId = `run_e2e_${counter}`;
    const message = String(input);
    // `attempt`: quantas vezes este texto ja chegou ao Hermes (1 = a primeira).
    const attempt = [...runs.values()].filter((entry) => entry.message === message).length + 1;
    runs.set(runId, { message, attempt });
    return HttpResponse.json({ run_id: runId });
  }),
  http.get(`${hermesOrigin()}/v1/runs/:runId/events`, ({ params, request }) => {
    const run = runs.get(String(params.runId));
    if (run === undefined) return new HttpResponse(null, { status: 404 });
    return new HttpResponse(sseStream(eventsFor(run.message, run.attempt), request.signal), {
      headers: { "Content-Type": "text/event-stream" },
    });
  }),
  http.post(`${hermesOrigin()}/v1/runs/:runId/stop`, () => HttpResponse.json({})),
  // Sem modelo configurado: o rastro fica sem os campos "Modelo" e "Provedor".
  http.get(`${hermesOrigin()}/api/model/options`, () => new HttpResponse(null, { status: 404 })),
];

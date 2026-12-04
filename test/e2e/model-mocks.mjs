import { http, HttpResponse } from "msw";

// Respostas fixas dos servicos de IA que o chat usa, para o e2e sem rede e sem aleatoriedade. Carregado so pelos
// processos API/Auth (via `external-mocks.mjs`); o navegador nunca chega a eles.
//
// O que a API chama quando uma mensagem sai do chat do web (sem `/hermes`):
//   1. JEV de entrada (POST api.typesafe.ai/v1/systemone): aqui responde `no` a todas as perguntas, e o pedido
//      cai na rota do Hermes ("tarefa de agente").
//   2. Hermes (HERMES_URL, `AI_AUTOMATION=on` em `global-setup.ts`): POST /v1/runs cria a execucao e
//      GET /v1/runs/{id}/events devolve o stream SSE que vira o passo atual e a resposta final do chat.
// O provedor OpenRouter (modelo fixo dos agentes por passos, modo modelo) nao e chamado por essa rota: o simulador
// dele entra aqui quando um cenario passar pelo JEV com `query`/`write`/`config`.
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

const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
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
    const { questions = {} } = await request.json();
    const answers = Object.fromEntries(
      Object.keys(questions).map((name) => [name, { type: "choice", choice: "no", confidence: 1, probabilities: { yes: 0, no: 1 } }]),
    );
    return HttpResponse.json({ model: "jev-e2e", answers });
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

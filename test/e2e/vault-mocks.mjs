import { http, HttpResponse } from "msw";

// Servicos de mentira da conferencia do vault (ADR 0066): o worker chama o endereco fixo de cada servico e confere a
// resposta. Nada sai da maquina. Chave com "recusada" no valor leva 401; as demais sao aceitas depois de uma espera
// curta, para a tela mostrar "Conferindo…" antes de virar "Válida".

const DELAY_MS = 800;

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });

function keyOf(request) {
  const authorization = request.headers.get("authorization") ?? "";
  if (authorization.startsWith("Bearer ")) return authorization.slice("Bearer ".length);
  return request.headers.get("x-api-key") ?? "";
}

async function answer(request) {
  await sleep(DELAY_MS, request.signal);
  // Sem corpo: o conferidor so olha o status e cancela o corpo; um corpo do MSW cancelado nunca termina.
  if (/recusad/i.test(keyOf(request))) return new HttpResponse(null, { status: 401 });
  return new HttpResponse(null, { status: 200 });
}

export const vaultMockHandlers = () => [
  http.get("https://openrouter.ai/api/v1/key", ({ request }) => answer(request)),
  http.get("https://api.anthropic.com/v1/models", ({ request }) => answer(request)),
  http.get("https://api.openai.com/v1/models", ({ request }) => answer(request)),
  http.get("https://backend.composio.dev/api/v3.1/connected_accounts", ({ request }) => answer(request)),
  http.post("https://api.exa.ai/search", ({ request }) => answer(request)),
  http.get("https://api.firecrawl.dev/v2/team/credit-usage", ({ request }) => answer(request)),
  http.get("https://api.github.com/user", ({ request }) => answer(request)),
];

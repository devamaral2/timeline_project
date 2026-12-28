import fs from "node:fs";
import path from "node:path";
import { expect, type Browser, type Page, type Request } from "@playwright/test";
import { waitForRun } from "./agent-runs-seam";
import { createNoteThroughApi, createProjectThroughApi, createTaskThroughApi } from "./task-api";
import { blockExternalBrowserRequests } from "./browser-network";
import { createE2eInviteForFile } from "./create-invite";
import { signedInTest } from "./signed-in-test";
import { connectModel } from "./connect-model";
import { AGENT_PROVIDER } from "./model-mocks.mjs";
import { fromApp, webUrl } from "./web-url";

/**
 * Varredura de páginas: cada `page.tsx` do web abre sem erro de página, sem `console.error` e sem requisição para
 * fora da origem do app. A lista de rotas é explícita (abaixo) e um teste de proteção compara com o disco: página
 * nova que não esteja na lista, nem nas exceções com motivo, faz o teste falhar com o caminho dela.
 */
const { test } = signedInTest(__filename);

const APP_DIR = path.resolve(__dirname, "../../apps/web/src/app");

interface Seed {
  taskName: string;
  taskId: string;
  projectName: string;
  projectId: string;
  noteName: string;
  noteId: string;
  /** Uma execução de agente que já terminou: a página abre pelo log, sem stream, que deixaria uma requisição em aberto. */
  runPrompt: string;
  runId: string;
  /** Uma tarefa agendada, para o detalhe e a edição dentro da área das execuções. */
  scheduledName: string;
  scheduledId: string;
}

interface Scenario {
  userId: string;
  seed: Seed;
}

interface PageCase {
  /** A rota como o Next a nomeia pela pasta (`/[userId]/tarefas/[taskId]`); é o que o teste de proteção compara com o disco. */
  route: string;
  /** `owner`: sessão do dono. `visitor`: navegador sem sessão (páginas públicas, que redirecionam quem já está logado). */
  as: "owner" | "visitor";
  /** O endereço real aberto, com os ids reais. */
  open: (scenario: Scenario) => string;
  /** Espera o conteúdo da página aparecer: só depois dele o console vale como veredito. */
  ready: (page: Page, scenario: Scenario) => Promise<void>;
  /**
   * Caminhos de API que respondem 401 de propósito nesta página (quem não tem sessão pergunta "quem sou eu?").
   * O Chromium registra esse 401 como `console.error`; só ele, só neste caminho e só com este status é descartado.
   */
  expectedUnauthorized?: string[];
  /** Como `expectedUnauthorized`, para o 404 de uma página que existe para dizer que o recurso não foi encontrado. */
  expectedNotFound?: string[];
  /** Como `expectedUnauthorized`, para o 409 de uma página que existe para dizer o que falta à pessoa. */
  expectedConflict?: string[];
}

// A varredura usa uma pessoa sem provedor ligado (a tela do vault exige o estado vazio): para ela o modo modelo não
// existe, e a lista de modelos, pedida pela tarefa e pela nota, responde 404 (#479).
const NO_MODEL = ["/api/requests/model/options"];

const CASES: PageCase[] = [
  {
    route: "/",
    as: "visitor",
    open: () => "/",
    ready: (page) => expect(page.getByLabel("E-mail")).toBeVisible(),
    // Sem sessão a tela de login pergunta a sessão e tenta renová-la: os dois respondem 401.
    expectedUnauthorized: ["/api/session", "/api/session/refresh"],
  },
  {
    route: "/compartilhado",
    as: "visitor",
    // Sem segredo no fragmento a página mostra o aviso de link inválido; o link válido está em share-link.e2e.spec.ts.
    open: () => "/compartilhado",
    ready: (page) => expect(page.getByRole("status")).toHaveText("Este link não vale mais. Peça um novo a quem o enviou."),
  },
  {
    route: "/convites/aceitar",
    as: "visitor",
    // Sem segredo no fragmento a página mostra o aviso de convite inválido (convite válido exigiria um administrador).
    open: () => "/convites/aceitar",
    ready: (page) => expect(page.getByRole("heading", { level: 1, name: "Este convite não é válido" })).toBeVisible(),
  },
  {
    route: "/[userId]",
    as: "owner",
    open: ({ userId }) => `/${userId}`,
    ready: (page) => expect(page.getByRole("button", { name: "Buscar e criar" })).toBeVisible(),
  },
  {
    route: "/[userId]/tarefas",
    as: "owner",
    open: ({ userId }) => `/${userId}/tarefas`,
    ready: (page, { seed }) => expect(page.getByRole("link", { name: seed.taskName })).toBeVisible(),
  },
  {
    route: "/[userId]/tarefas/nova",
    as: "owner",
    open: ({ userId }) => `/${userId}/tarefas/nova`,
    ready: (page) => expect(page.getByRole("textbox", { name: "Título" })).toBeVisible(),
  },
  {
    route: "/[userId]/tarefas/[taskId]",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/tarefas/${seed.taskId}`,
    ready: (page, { seed }) => expect(page.getByRole("heading", { level: 1, name: seed.taskName })).toBeVisible(),
    expectedNotFound: NO_MODEL,
  },
  {
    route: "/[userId]/tarefas/[taskId]/editar",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/tarefas/${seed.taskId}/editar`,
    ready: (page) => expect(page.getByRole("form", { name: "Campos da tarefa" })).toBeVisible(),
  },
  {
    route: "/[userId]/projetos/[projectId]",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/projetos/${seed.projectId}`,
    ready: (page, { seed }) => expect(page.getByRole("heading", { level: 1, name: seed.projectName })).toBeVisible(),
  },
  {
    route: "/[userId]/notas",
    as: "owner",
    open: ({ userId }) => `/${userId}/notas`,
    ready: (page, { seed }) => expect(page.getByRole("link", { name: seed.noteName })).toBeVisible(),
  },
  {
    route: "/[userId]/execucoes",
    as: "owner",
    open: ({ userId }) => `/${userId}/execucoes`,
    ready: (page, { seed }) => expect(page.getByRole("link", { name: seed.runPrompt })).toBeVisible(),
  },
  {
    route: "/[userId]/assistente",
    as: "owner",
    open: ({ userId }) => `/${userId}/assistente`,
    ready: (page) => expect(page.getByLabel("Mensagem para o assistente")).toBeVisible(),
  },
  {
    route: "/[userId]/execucoes/agendadas",
    as: "owner",
    open: ({ userId }) => `/${userId}/execucoes/agendadas`,
    // A lista das agendadas saiu (ADR 0045): a rota redireciona para as execucoes, onde a tarefa agendada e uma thread da aba
    // Rotinas (a lista abre em Aguardando revisao).
    ready: async (page, { userId, seed }) => {
      await expect(page).toHaveURL(new RegExp(`/${userId}/execucoes$`));
      await page.getByRole("tab", { name: /^Rotinas, \d+$/ }).click();
      await expect(page.getByRole("tabpanel", { name: /^Rotinas, \d+$/ }).getByRole("link", { name: seed.scheduledName })).toBeVisible();
    },
  },
  {
    route: "/[userId]/execucoes/agendadas/nova",
    as: "owner",
    open: ({ userId }) => `/${userId}/execucoes/agendadas/nova`,
    ready: (page) => expect(page.getByRole("textbox", { name: "Instrução" })).toBeVisible(),
  },
  {
    route: "/[userId]/execucoes/agendadas/[agendadaId]",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/execucoes/agendadas/${seed.scheduledId}`,
    ready: (page, { seed }) => expect(page.getByRole("heading", { level: 1, name: seed.scheduledName })).toBeVisible(),
  },
  {
    route: "/[userId]/execucoes/agendadas/[agendadaId]/editar",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/execucoes/agendadas/${seed.scheduledId}/editar`,
    ready: (page, { seed }) => expect(page.getByRole("textbox", { name: "Título" })).toHaveValue(seed.scheduledName),
  },
  {
    route: "/[userId]/execucoes/[runId]",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/execucoes/${seed.runId}`,
    ready: (page, { seed }) => expect(page.getByRole("heading", { level: 1, name: seed.runPrompt })).toBeVisible(),
  },
  {
    // A execucao avulsa abre a propria thread, de mesmo id da primeira execucao (ADR 0045).
    route: "/[userId]/execucoes/threads/[threadId]",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/execucoes/threads/${seed.runId}`,
    ready: (page, { seed }) => expect(page.getByRole("heading", { level: 1, name: seed.runPrompt })).toBeVisible(),
  },
  {
    // A conversa de leitura da thread que nao e chat: a execucao avulsa e uma thread `run`, entao abre aqui.
    route: "/[userId]/execucoes/threads/[threadId]/conversa",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/execucoes/threads/${seed.runId}/conversa`,
    ready: (page, { seed }) => expect(page.getByRole("heading", { level: 1, name: seed.runPrompt })).toBeVisible(),
  },
  {
    route: "/[userId]/vault",
    as: "owner",
    open: ({ userId }) => `/${userId}/vault`,
    // O dono da varredura não tem chave: a consulta abre no estado vazio.
    ready: (page) => expect(page.getByText("Você ainda não salvou nenhuma chave.", { exact: false })).toBeVisible(),
  },
  {
    route: "/[userId]/agentes",
    as: "owner",
    open: ({ userId }) => `/${userId}/agentes`,
    ready: (page) => expect(page.getByRole("heading", { level: 1, name: "Agentes" })).toBeVisible(),
    // Sem provedor ligado a tela pede o seletor de modelos, como a tarefa e a nota.
    expectedNotFound: NO_MODEL,
  },
  {
    route: "/[userId]/provedores",
    as: "owner",
    open: ({ userId }) => `/${userId}/provedores`,
    // O dono da varredura não tem serviço ligado: a página abre com os serviços do catálogo (o padrão pode estar sem chave).
    ready: (page) => expect(page.getByRole("list", { name: "Para ligar" }).getByRole("listitem").first()).toBeVisible(),
  },
  {
    route: "/[userId]/conexoes",
    as: "owner",
    open: ({ userId }) => `/${userId}/conexoes`,
    // O dono da varredura não tem chave do Composio: a tela pede a chave ali mesmo, sem chamar o serviço.
    ready: (page) => expect(page.getByText("Falta a sua chave do Composio.", { exact: false })).toBeVisible(),
  },
  {
    route: "/[userId]/conexoes/[slug]",
    as: "owner",
    open: ({ userId }) => `/${userId}/conexoes/gmail`,
    ready: (page) => expect(page.getByText("Falta a sua chave do Composio.", { exact: false })).toBeVisible(),
    expectedConflict: ["/api/ai/connections/toolkits/gmail"],
  },
  {
    route: "/[userId]/pastas",
    as: "owner",
    open: ({ userId }) => `/${userId}/pastas`,
    // Sem computador relatado; o caminho com um está em folders.e2e.spec.ts.
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: "Abrir pasta", level: 1 })).toBeVisible();
      await expect(page.getByText(/^Nenhum computador por aqui\./)).toBeVisible();
    },
  },
  {
    route: "/[userId]/repositorios",
    as: "owner",
    open: ({ userId }) => `/${userId}/repositorios`,
    // Os dois vazios só aparecem depois que a lista de escolhidos e a de permissões chegaram.
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: "Repositórios", level: 1 })).toBeVisible();
      await expect(page.getByText("Nenhum repositório escolhido.")).toBeVisible();
      await expect(page.getByText(/^Nada sempre permitido\./)).toBeVisible();
    },
  },
  {
    route: "/[userId]/computador",
    as: "owner",
    open: ({ userId }) => `/${userId}/computador`,
    // A tela ao vivo é de computer-screen.e2e. Aqui o box é o local (AGENT_LOCAL_BOX_URL) e não responde por quem varre.
    ready: (page) => expect(page.getByRole("region", { name: "Tela do computador" }).getByRole("status")).toContainText("Não há computador disponível: no modo local"),
  },
  {
    route: "/[userId]/notas/nova",
    as: "owner",
    open: ({ userId }) => `/${userId}/notas/nova`,
    ready: (page) => expect(page.getByRole("textbox", { name: "Nome do artefato" })).toBeVisible(),
  },
  {
    route: "/[userId]/notas/[noteId]",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/notas/${seed.noteId}`,
    ready: (page, { seed }) => expect(page.getByRole("heading", { level: 1, name: seed.noteName })).toBeVisible(),
    expectedNotFound: NO_MODEL,
  },
  {
    route: "/[userId]/notas/[noteId]/editar",
    as: "owner",
    open: ({ userId, seed }) => `/${userId}/notas/${seed.noteId}/editar`,
    ready: (page) => expect(page.getByRole("form", { name: "Campos do artefato" })).toBeVisible(),
  },
];

/** Páginas que não entram na varredura, cada uma com o motivo. Página nova entra em `CASES`; só entra aqui com motivo. */
const EXCEPTIONS: Record<string, string> = {
  "/[userId]/chaves-de-acesso": "a tela saiu e o endereço antigo só responde 404 (access-keys.e2e)",
};

/**
 * Um dado só de cada tipo por usuário, criado pela API na primeira página que precisa. A chave é o usuário: com a ordem
 * aleatória e mais de um worker, o `beforeAll` de `signedInTest` pode rodar de novo no mesmo processo, com usuários
 * novos, e o dado semeado para o anterior não existe para eles.
 */
const seeded = new Map<string, Promise<Seed>>();
function seedOnce(page: Page, userId: string): Promise<Seed> {
  const existing = seeded.get(userId);
  if (existing) return existing;
  const seed = (async () => {
    const stamp = Date.now();
    const projectName = `Projeto da varredura ${stamp}`;
    const projectId = await createProjectThroughApi(page, projectName);
    const taskName = `Tarefa da varredura ${stamp}`;
    const taskId = await createTaskThroughApi(page, {
      name: taskName,
      description: "Conferir cada página do web.",
      status: "todo",
      tags: ["varredura"],
      projectId,
    });
    const noteName = `Nota da varredura ${stamp}`;
    const noteId = await createNoteThroughApi(page, noteName, "Texto da nota para a varredura.");
    const runPrompt = `Execução da varredura ${stamp}`;
    // A execução usa o modelo de quem a pede (#480). A chave sai em seguida: as telas do vault e dos provedores são vazias.
    await connectModel(page);
    const created = await page.request.post(webUrl("/api/agent-runs"), { data: { prompt: runPrompt, projectId }, headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() } });
    expect(created.status()).toBe(201);
    const runId = ((await created.json()) as { id: string }).id;
    // O worker de verdade a roda com o modelo simulado (resposta padrao): a varredura abre a execucao ja concluida.
    expect((await waitForRun(runId)).status).toBe("succeeded");
    expect((await page.request.delete(webUrl(`/api/ai/vault/${AGENT_PROVIDER}`), { headers: fromApp() })).ok()).toBeTruthy();
    const scheduledName = `Agendada da varredura ${stamp}`;
    const scheduled = await page.request.post(webUrl("/api/requests/scheduled"), {
      data: {
        name: scheduledName,
        description: "Diga uma frase curta.",
        projectId,
        schedule: { mode: "repeat", date: "2030-01-01", time: "07:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "0 7 * * *", timeZone: "America/Sao_Paulo" },
      },
      headers: { ...fromApp(), "Idempotency-Key": crypto.randomUUID() },
    });
    expect(scheduled.status()).toBe(201);
    const scheduledId = ((await scheduled.json()) as { taskId: string }).taskId;
    return { taskName, taskId, projectName, projectId, noteName, noteId, runPrompt, runId, scheduledName, scheduledId };
  })();
  seeded.set(userId, seed);
  return seed;
}

interface Problems {
  pageErrors: string[];
  consoleErrors: string[];
  externalRequests: string[];
  /** As requisições que a página já começou e ainda não terminaram (nem falharam). */
  inFlight: Set<Request>;
}

type ExpectedFailures = Pick<PageCase, "expectedUnauthorized" | "expectedNotFound" | "expectedConflict">;

/** Registra tudo o que uma página faz de errado desde já (antes da navegação). */
function watchProblems(page: Page, { expectedUnauthorized = [], expectedNotFound = [], expectedConflict = [] }: ExpectedFailures = {}): Problems {
  const problems: Problems = { pageErrors: [], consoleErrors: [], externalRequests: [], inFlight: new Set() };
  const appOrigin = new URL(webUrl()).origin;
  page.on("pageerror", (error) => problems.pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const { url } = message.location();
    const expected = (status: number, paths: string[]) =>
      message.text().startsWith(`Failed to load resource: the server responded with a status of ${status}`) &&
      paths.includes(new URL(url || "about:blank").pathname);
    if (!expected(401, expectedUnauthorized) && !expected(404, expectedNotFound) && !expected(409, expectedConflict)) problems.consoleErrors.push(`${message.text()} (${url})`);
  });
  // `blockExternalBrowserRequests` aborta o que sai da origem do app; aqui cada tentativa vira falha do teste.
  page.on("request", (request) => {
    problems.inFlight.add(request);
    const url = new URL(request.url());
    if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== appOrigin) problems.externalRequests.push(request.url());
  });
  page.on("requestfinished", (request) => problems.inFlight.delete(request));
  page.on("requestfailed", (request) => problems.inFlight.delete(request));
  return problems;
}

/**
 * Deixa chamadas e efeitos que vêm depois do primeiro conteúdo terminarem antes do veredito: espera a página não ter
 * requisição em andamento, dá dois quadros de animação (efeitos que disparam outra chamada) e confere de novo.
 */
async function waitForPageToSettle(page: Page, problems: Problems) {
  await expect.poll(() => problems.inFlight.size, { message: "requisições ainda em andamento" }).toBe(0);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect.poll(() => problems.inFlight.size, { message: "requisições disparadas depois do primeiro conteúdo" }).toBe(0);
}

/** Abre o endereço em `target` e exige que a página apareça sem erro de página, sem `console.error` e sem requisição externa. */
async function expectCleanOpen(target: Page, label: string, address: string, ready: () => Promise<void>, expectedFailures?: ExpectedFailures) {
  const problems = watchProblems(target, expectedFailures);
  await target.goto(webUrl(address));
  await ready();
  await waitForPageToSettle(target, problems);

  expect.soft(problems.pageErrors, `erros de página em ${label}`).toEqual([]);
  expect.soft(problems.consoleErrors, `console.error em ${label}`).toEqual([]);
  expect.soft(problems.externalRequests, `requisições externas em ${label}`).toEqual([]);
}

/** Um navegador sem sessão: contexto novo com estado vazio (sem ele herdaria o storageState do dono). */
async function withVisitorPage(browser: Browser, run: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const visitorPage = await context.newPage();
    await blockExternalBrowserRequests(visitorPage);
    await run(visitorPage);
  } finally {
    await context.close();
  }
}

for (const pageCase of CASES) {
  test(`the page ${pageCase.route} opens with no page error, no console error and no external request`, async ({ page, browser, owner }) => {
    const scenario: Scenario = { userId: owner.id, seed: await seedOnce(page, owner.id) };
    const sweep = (target: Page) => expectCleanOpen(target, pageCase.route, pageCase.open(scenario), () => pageCase.ready(target, scenario), pageCase);
    if (pageCase.as === "owner") await sweep(page);
    else await withVisitorPage(browser, sweep);
  });
}

// O convite aceitável é a outra forma da mesma página (o formulário em vez do aviso de convite inválido).
test("the page /convites/aceitar with a valid invite shows the form with no page error, no console error and no external request", async ({ browser }) => {
  const invite = await createE2eInviteForFile(__filename);
  await withVisitorPage(browser, (visitor) => {
    const link = new URL(invite.link);
    return expectCleanOpen(visitor, "/convites/aceitar (convite válido)", `${link.pathname}${link.hash}`, () => expect(visitor.getByRole("heading", { name: `Olá, ${invite.name}` })).toBeVisible());
  });
});

/** Todas as rotas de página que o Next enxerga em `apps/web/src/app`, cada uma com o caminho do arquivo. */
function pagesOnDisk(): { route: string; file: string }[] {
  return fs
    .readdirSync(APP_DIR, { recursive: true, encoding: "utf8" })
    .filter((entry) => path.basename(entry) === "page.tsx")
    .map((entry) => {
      const segments = path.dirname(entry).split(path.sep).filter((segment) => segment !== "." && !/^\(.*\)$/.test(segment));
      return { route: `/${segments.join("/")}`, file: `apps/web/src/app/${entry.split(path.sep).join("/")}` };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
}

test("every page of the web is in the sweep list or in the exceptions with a reason", () => {
  const listed = new Set(CASES.map((pageCase) => pageCase.route));
  const forgotten = pagesOnDisk()
    .filter(({ route }) => !listed.has(route) && !(route in EXCEPTIONS))
    .map(({ file }) => file);
  expect(forgotten, "página sem entrada na lista de varredura: inclua em CASES (ou em EXCEPTIONS, com o motivo)").toEqual([]);

  // O inverso: entrada que não aponta mais para uma página, ou exceção sem motivo, também é esquecimento.
  const onDisk = new Set(pagesOnDisk().map(({ route }) => route));
  expect([...listed, ...Object.keys(EXCEPTIONS)].filter((route) => !onDisk.has(route)), "rota da lista sem page.tsx").toEqual([]);
  expect(Object.entries(EXCEPTIONS).filter(([, reason]) => reason.trim() === "").map(([route]) => route), "exceção sem motivo").toEqual([]);
  expect([...listed].filter((route) => route in EXCEPTIONS), "rota ao mesmo tempo na lista e nas exceções").toEqual([]);
});

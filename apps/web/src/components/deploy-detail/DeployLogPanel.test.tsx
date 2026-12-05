import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DeployRunSnapshot, DeploySession, DeployStepState, TaskDto } from "@repo/contracts";
import { DEPLOY_LOG_CUT_MARK } from "@/lib/deploy/deploy-log-model";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import {
  advanceDeployRun, appendDeployLog, deployArea, deployLogRow, deployLogSize, deployRunFixture, deployRunRow, deployStepFixture,
} from "@/test/fake-api/deploy";
import { taskFixture } from "@/test/fake-api/tasks";

/**
 * O painel de log da etapa escolhida (spec #249, tickets #253 e #254): o texto em mono com as cores do terminal no tom do
 * tema, a hora de chegada de cada pedaço, o aviso "Ao vivo", a chave "Seguir automaticamente" e os estados vazios,
 * dentro da gaveta aberta, abaixo da lista de etapas. Os tons saem em `data-tone` (a cor em si vem do CSS e dos tokens).
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => "/user-1/tarefas/deploy-1" }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { DeployTaskDetailView } = await import("./DeployTaskDetailView");

let api: FakeApi;
const at = (time: string) => `2026-12-04T${time}.000Z`;
const step = (id: string, state: DeployStepState, extra: Partial<DeployRunSnapshot["sessions"][number]["steps"][number]> = {}) =>
  deployStepFixture({ id, name: id, state, ...extra });
const session = (id: string, title: string, steps: ReturnType<typeof step>[]): DeploySession => ({ id, title, steps });

function runningRun(logBytes = 0): DeployRunSnapshot {
  return deployRunFixture({
    sessions: [
      session("checks", "Verificações", [step("biome", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40"), logBytes: 14 })]),
      session("unit-build", "Unit e build", [
        step("unit", "running", { startedAt: at("13:01:20"), logBytes }),
        step("build", "pending"),
      ]),
    ],
  });
}

function seed(snapshot: DeployRunSnapshot, logs: ReturnType<typeof deployLogRow>[]) {
  api = createFakeApi({ areas: [deployArea], seed: { deployRuns: [deployRunRow("deploy-1", snapshot)], deployLogs: logs } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return taskFixture({
    id: "deploy-1", actor: "agent", kind: "deploy", status: snapshot.status, name: "Deploy braid 04/12/2026 10:00:05",
    createdAt: at("13:00:05"), updatedAt: at("13:00:05"), startedAt: at("13:00:05"), ...({} as Partial<TaskDto>),
  });
}

const view = (task: TaskDto) => render(<DeployTaskDetailView userId="user-1" task={task} onChanged={async () => {}} onPull={async () => {}} />);
const logReads = (stepId: string) => api.calls.filter((call) => call.pathname === `/api/tasks/deploy-1/deploy/steps/${stepId}/log`);
const bodyOf = (region: HTMLElement) => region.querySelector<HTMLElement>("[data-log-body]") as HTMLElement;
/** As linhas do log da região, como `[hora, texto]` (a hora é vazia fora da primeira linha de cada pedaço). */
const rowsOf = (region: HTMLElement) =>
  Array.from(region.querySelectorAll("[data-line]")).map((row) => [row.querySelector("[data-time]")?.textContent ?? "", row.querySelector("[data-text]")?.textContent ?? ""]);
const texts = (region: HTMLElement) => rowsOf(region).map(([, text]) => text);

/** jsdom não rola: dá ao corpo do log um `scrollHeight`, um `clientHeight` e um `scrollTop` que se prende ao fim, como o navegador. */
function scrollable(body: HTMLElement, state: { height: number; client: number; top: number }) {
  Object.defineProperty(body, "scrollHeight", { configurable: true, get: () => state.height });
  Object.defineProperty(body, "clientHeight", { configurable: true, get: () => state.client });
  Object.defineProperty(body, "scrollTop", {
    configurable: true,
    get: () => state.top,
    set: (value: number) => {
      state.top = Math.max(0, Math.min(value, state.height - state.client));
    },
  });
}
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(at("13:03:05")));
});
afterEach(() => vi.useRealTimers());

test("a etapa escolhida mostra o log dela em mono, numa região nomeada dentro da gaveta aberta", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["> vitest run\n", "3 testes\n"])]));

  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(texts(region)).toEqual(["> vitest run", "3 testes"]));
  const drawer = screen.getByRole("list", { name: "Etapas de Unit e build" }).closest("li");
  expect(drawer).toContainElement(region);
  expect(logReads("unit")[0]?.query.offset).toBe("0");
});

test("escolher outra etapa mostra o log dela e não o da anterior, e o nome do botão da etapa não muda", async () => {
  view(seed(runningRun(), [
    deployLogRow("deploy-1", "unit", ["log do unit\n"]),
    deployLogRow("deploy-1", "biome", ["log do biome\n"]),
  ]));
  await screen.findByRole("region", { name: "Log de unit" });
  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));

  const biome = await screen.findByRole("button", { name: /biome/ });
  expect(biome).toHaveAccessibleName(/^biome/);
  fireEvent.click(biome);

  const region = await screen.findByRole("region", { name: "Log de biome" });
  await waitFor(() => expect(region).toHaveTextContent("log do biome"));
  expect(screen.queryByText(/log do unit/)).not.toBeInTheDocument();
  expect(logReads("biome")[0]?.query.offset).toBe("0");
});

test("a etapa que roda é relida a cada 2 s a partir do deslocamento já lido, e o texto novo entra no fim", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(region).toHaveTextContent("linha 1"));

  appendDeployLog(api, "deploy-1", "unit", "linha 2\n");
  await tick(2000);

  await waitFor(() => expect(texts(region)).toEqual(["linha 1", "linha 2"]));
  const offsets = logReads("unit").map((call) => call.query.offset);
  expect(offsets.slice(0, 2)).toEqual(["0", "8"]);
  expect(offsets.filter((offset) => offset === "0")).toHaveLength(1);
});

test("o texto lido não é baixado de novo: cada leitura pede só o que passou do deslocamento", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["aaa\n"])]));
  await waitFor(() => expect(logReads("unit")).toHaveLength(1));
  await tick(2000);
  await tick(2000);

  const bodies = logReads("unit").map((call) => call.query.offset);
  expect(bodies).toEqual(["0", "4", "4"]);
  expect(texts(screen.getByRole("region", { name: "Log de unit" }))).toEqual(["aaa"]);
});

test("quando a etapa termina, uma última leitura traz o resto que o instantâneo declara, e depois a tela para de ler", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["parte 1\n"])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(region).toHaveTextContent("parte 1"));

  appendDeployLog(api, "deploy-1", "unit", "parte 2\n");
  advanceDeployRun(api, "deploy-1", {
    status: "completed", finishedAt: at("13:09:00"), conclusion: "ok",
    sessions: [
      session("unit-build", "Unit e build", [step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20"), logBytes: deployLogSize(api, "deploy-1", "unit") }), step("build", "passed")]),
    ],
  });
  await tick(3000);
  await waitFor(() => expect(texts(region)).toEqual(["parte 1", "parte 2"]));

  const reads = logReads("unit").length;
  await tick(10_000);
  expect(logReads("unit")).toHaveLength(reads);
});

test("a etapa com o texto apagado pela retenção diz \"Log removido\" no lugar do texto e não lê mais", async () => {
  const removed = deployLogRow("deploy-1", "unit", [20], { removed: true });
  const finished = deployRunFixture({
    status: "completed", finishedAt: at("13:09:00"), conclusion: "ok",
    sessions: [session("unit-build", "Unit e build", [step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20"), logBytes: 20 })])],
  });
  view(seed(finished, [removed]));
  fireEvent.click(await screen.findByRole("button", { name: /Unit e build/ }));

  const region = await screen.findByRole("region", { name: "Log de unit" });

  await waitFor(() => expect(region).toHaveTextContent("Log removido"));
  expect(region.querySelector("pre")).toBeNull();
  expect(region).not.toHaveTextContent("Sem log ainda");
  const reads = logReads("unit").length;
  await tick(10_000);
  expect(logReads("unit")).toHaveLength(reads);
});

test("a etapa sem texto que nunca teve log continua dizendo \"Sem log ainda\", mesmo na execução já limpa", async () => {
  const finished = deployRunFixture({
    status: "completed", finishedAt: at("13:09:00"), conclusion: "ok",
    sessions: [session("unit-build", "Unit e build", [step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20") })])],
  });
  view(seed(finished, []));
  fireEvent.click(await screen.findByRole("button", { name: /Unit e build/ }));

  const region = await screen.findByRole("region", { name: "Log de unit" });

  await waitFor(() => expect(region).toHaveTextContent("Sem log ainda"));
  expect(region).not.toHaveTextContent("Log removido");
});

test("o log cortado pelo teto mostra um aviso no lugar do trecho que falta", async () => {
  const cut = deployLogRow("deploy-1", "unit", ["começo\n", 5000, "fim\n"], { cut: true });
  view(seed(runningRun(), [cut]));

  const region = await screen.findByRole("region", { name: "Log de unit" });

  await waitFor(() => expect(region).toHaveTextContent("começo"));
  expect(texts(region)).toEqual(["começo", DEPLOY_LOG_CUT_MARK, "fim"]);
});

test("a etapa sem log ainda diz que não há log, e a falha numa leitura mantém o que está na tela e tenta de novo", async () => {
  const task = seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]);
  view(task);
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(region).toHaveTextContent("linha 1"));

  api.failNext("GET", "/api/tasks/deploy-1/deploy/steps/unit/log", 500);
  await tick(2000);
  expect(await within(region).findByText(/Não foi possível ler o log/)).toBeInTheDocument();
  expect(region).toHaveTextContent("linha 1");

  appendDeployLog(api, "deploy-1", "unit", "linha 2\n");
  await tick(2000);
  await waitFor(() => expect(texts(region)).toEqual(["linha 1", "linha 2"]));
  expect(within(region).queryByText(/Não foi possível ler o log/)).not.toBeInTheDocument();
});

test("a etapa terminada sem texto (logBytes 0) cuja primeira leitura falha continua tentando até ler", async () => {
  const done = deployRunFixture({
    status: "completed", finishedAt: at("13:09:00"), conclusion: "ok",
    sessions: [session("unit-build", "Unit e build", [step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20"), logBytes: 0 })])],
  });
  const task = seed(done, []);
  api.failNext("GET", "/api/tasks/deploy-1/deploy/steps/unit/log", 500);
  view(task);
  fireEvent.click(await screen.findByRole("button", { name: /Unit e build/ }));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  expect(await within(region).findByText(/Não foi possível ler o log/)).toBeInTheDocument();

  await tick(2000);
  await waitFor(() => expect(logReads("unit").length).toBeGreaterThan(1));
  await waitFor(() => expect(within(region).queryByText(/Não foi possível ler o log/)).not.toBeInTheDocument());
  expect(region).toHaveTextContent("Sem log ainda");

  // Uma leitura que deu certo e veio vazia para a leitura: a tela para de ler.
  const reads = logReads("unit").length;
  await tick(10_000);
  expect(logReads("unit")).toHaveLength(reads);
});

test("a mensagem de estado do log é uma região de status educada, e as linhas anexadas ficam fora dela", async () => {
  const task = seed(runningRun(), []);
  view(task);
  const region = await screen.findByRole("region", { name: "Log de unit" });
  const status = await within(region).findByText(/Sem log ainda/);
  const live = status.closest("[role=status]") as HTMLElement;
  expect(live).not.toBeNull();
  expect(bodyOf(region).contains(live)).toBe(true);

  appendDeployLog(api, "deploy-1", "unit", "linha 1\n");
  await tick(2000);
  await waitFor(() => expect(region).toHaveTextContent("linha 1"));
  expect(live).toBeEmptyDOMElement();
  expect(live.querySelector("[data-line]")).toBeNull();
  expect(region.querySelector("[data-line]")?.closest("[role=status]")).toBeNull();
  expect(bodyOf(region)).not.toHaveAttribute("role");
  expect(bodyOf(region)).not.toHaveAttribute("aria-live");
});

test("uma etapa na fila mostra que a etapa começa quando a anterior terminar", async () => {
  const snapshot = deployRunFixture({
    sessions: [session("checks", "Verificações", [step("biome", "pending")])],
  });
  view(seed(snapshot, []));
  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));

  const region = await screen.findByRole("region", { name: "Log de biome" });

  expect(await within(region).findByText("Sem log ainda. A etapa começa quando a anterior terminar.")).toBeInTheDocument();
});

test("uma etapa pulada mostra a nota do pipeline no lugar do log, e uma que terminou sem texto diz Sem log ainda", async () => {
  const snapshot = deployRunFixture({
    sessions: [session("checks", "Verificações", [
      step("biome", "skipped", { note: "O unit falhou" }),
      step("tipos", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40") }),
    ])],
  });
  view(seed(snapshot, []));
  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));

  fireEvent.click(await screen.findByRole("button", { name: /biome/ }));
  const skipped = await screen.findByRole("region", { name: "Log de biome" });
  expect(within(skipped).getByText("O unit falhou")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /tipos/ }));
  const passed = await screen.findByRole("region", { name: "Log de tipos" });
  expect(await within(passed).findByText("Sem log ainda.")).toBeInTheDocument();
});

test("as cores do terminal viram o tom do tema em cada trecho e nenhum outro escape chega ao texto", async () => {
  const ESC = "\u001b";
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", [
    `${ESC}[32m✓${ESC}[0m passou ${ESC}[2m12 ms${ESC}[0m\n`,
    `${ESC}[33maviso${ESC}[0m e ${ESC}[1;31mfalha${ESC}[0m\n`,
    `${ESC}]8;;https://exemplo.com${ESC}\\link${ESC}]8;;${ESC}\\ ${ESC}[38;5;200mroxo${ESC}[0m ${ESC}[2K${ESC}[44mazul${ESC}[0m\n`,
  ])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(texts(region)).toHaveLength(3));

  const tone = (text: string) => within(region).getByText(text).getAttribute("data-tone");
  expect(tone("✓")).toBe("success");
  expect(tone("12 ms")).toBe("dim");
  expect(tone("aviso")).toBe("warning");
  expect(tone("falha")).toBe("failure");
  expect(tone("passou")).toBe("plain");
  expect(texts(region)).toEqual(["✓ passou 12 ms", "aviso e falha", "link roxo azul"]);
  expect(region.textContent).not.toContain(ESC);
  expect(region.textContent).not.toMatch(/\[3\dm|\[0m|8;;/);
});

test("a hora de chegada aparece na primeira linha de cada pedaço, e as outras linhas do pedaço ficam sem hora", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["a\nb\n"], { receivedAt: at("13:01:30") })]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(rowsOf(region)).toHaveLength(2));

  appendDeployLog(api, "deploy-1", "unit", "c\n", at("13:05:10"));
  await tick(2000);

  await waitFor(() => expect(rowsOf(region)).toEqual([["10:01", "a"], ["", "b"], ["10:05", "c"]]));
});

/** A etapa `unit` termina e o `build` segue rodando: a sessão continua aberta e a pessoa fixa `unit`, então o painel dela fica na tela. */
function finishUnit(logBytes: number) {
  advanceDeployRun(api, "deploy-1", {
    sessions: [
      session("checks", "Verificações", [step("biome", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40"), logBytes: 14 })]),
      session("unit-build", "Unit e build", [
        step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20"), logBytes }),
        step("build", "running", { startedAt: at("13:01:20") }),
      ]),
    ],
  });
}

test("o Ao vivo só aparece enquanto a etapa roda e sai quando ela termina, com o painel ainda na tela", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]));
  fireEvent.click(await screen.findByRole("button", { name: /^unit/ }));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  expect(await within(region).findByText("Ao vivo")).toBeInTheDocument();

  finishUnit(deployLogSize(api, "deploy-1", "unit"));
  await tick(3000);

  await waitFor(() => expect(within(region).queryByText("Ao vivo")).not.toBeInTheDocument());
  expect(region).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^unit/ })).toHaveTextContent("feito");
});

test("o Ao vivo sai assim que o instantâneo diz que a etapa terminou, mesmo se a última leitura do log ainda dizia que rodava", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]));
  fireEvent.click(await screen.findByRole("button", { name: /^unit/ }));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  expect(await within(region).findByText("Ao vivo")).toBeInTheDocument();

  await tick(2000); // a leitura do log ainda diz que a etapa roda
  finishUnit(deployLogSize(api, "deploy-1", "unit"));
  await tick(1000); // o instantâneo (a cada 3 s) chega antes da próxima leitura do log

  await waitFor(() => expect(screen.getByRole("button", { name: /^unit/ })).toHaveTextContent("feito"));
  expect(region).toBeInTheDocument();
  expect(within(region).queryByText("Ao vivo")).not.toBeInTheDocument();
});

test("o Ao vivo não aparece numa etapa na fila nem numa que já terminou", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "biome", ["feito\n"])]));
  await screen.findByRole("region", { name: "Log de unit" });
  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));
  fireEvent.click(await screen.findByRole("button", { name: /biome/ }));

  const region = await screen.findByRole("region", { name: "Log de biome" });
  await waitFor(() => expect(texts(region)).toEqual(["feito"]));
  expect(within(region).queryByText("Ao vivo")).not.toBeInTheDocument();
});

test("o Ao vivo não anima com movimento reduzido: o CSS desliga a animação do ponto", () => {
  const css = readFileSync(join(__dirname, "deploy-detail.module.css"), "utf8");
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));

  expect(css).toMatch(/\.liveDot\s*\{[^}]*animation:/);
  expect(reduced).toMatch(/\.liveDot\s*\{[^}]*animation:\s*none/);
  expect(reduced).toMatch(/\.followTrack[^{]*\{[^}]*transition:\s*none/);
});

test("a região do log tem nome e a chave Seguir automaticamente nasce ligada, anunciada como chave com estado", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha\n"])]));

  const region = await screen.findByRole("region", { name: "Log de unit" });
  const follow = within(region).getByRole("switch", { name: "Seguir automaticamente" });

  expect(follow).toHaveAttribute("aria-checked", "true");
  expect(within(region).getByRole("button", { name: "Ir para o final" })).toBeInTheDocument();
});

test("seguindo, o texto novo rola o log para o fim; rolar para cima desliga e o texto novo deixa de puxar a vista", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(texts(region)).toEqual(["linha 1"]));
  const geometry = { height: 1000, client: 300, top: 0 };
  scrollable(bodyOf(region), geometry);
  const follow = within(region).getByRole("switch", { name: "Seguir automaticamente" });

  appendDeployLog(api, "deploy-1", "unit", "linha 2\n");
  await tick(2000);
  await waitFor(() => expect(texts(region)).toHaveLength(2));
  expect(geometry.top).toBe(700);
  expect(follow).toHaveAttribute("aria-checked", "true");

  geometry.top = 100;
  fireEvent.scroll(bodyOf(region));
  expect(follow).toHaveAttribute("aria-checked", "false");

  geometry.height = 1200;
  appendDeployLog(api, "deploy-1", "unit", "linha 3\n");
  await tick(2000);
  await waitFor(() => expect(texts(region)).toHaveLength(3));
  expect(geometry.top).toBe(100);
});

test("o próprio salto para o fim não desliga o seguir, e uma rolada que ainda está no fim também não", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(texts(region)).toEqual(["linha 1"]));
  const geometry = { height: 1000, client: 300, top: 0 };
  scrollable(bodyOf(region), geometry);

  appendDeployLog(api, "deploy-1", "unit", "linha 2\n");
  await tick(2000);
  await waitFor(() => expect(geometry.top).toBe(700));
  fireEvent.scroll(bodyOf(region));
  geometry.top = 695;
  fireEvent.scroll(bodyOf(region));

  expect(within(region).getByRole("switch", { name: "Seguir automaticamente" })).toHaveAttribute("aria-checked", "true");
});

test("Ir para o final volta ao fim e religa o seguir; ligar a chave também leva ao fim, e desligá-la o solta", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(texts(region)).toEqual(["linha 1"]));
  const geometry = { height: 1000, client: 300, top: 0 };
  scrollable(bodyOf(region), geometry);
  const follow = within(region).getByRole("switch", { name: "Seguir automaticamente" });
  geometry.top = 50;
  fireEvent.scroll(bodyOf(region));
  expect(follow).toHaveAttribute("aria-checked", "false");

  fireEvent.click(within(region).getByRole("button", { name: "Ir para o final" }));
  expect(geometry.top).toBe(700);
  expect(follow).toHaveAttribute("aria-checked", "true");

  fireEvent.click(follow);
  expect(follow).toHaveAttribute("aria-checked", "false");
  geometry.top = 20;
  fireEvent.click(follow);
  expect(follow).toHaveAttribute("aria-checked", "true");
  expect(geometry.top).toBe(700);
});

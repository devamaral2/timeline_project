import { sensitiveDataText } from "@repo/contracts";
import type { RequestDto } from "@repo/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { agentFailureText } from "@/lib/agent-chat/use-agent-chat";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";
import { type AgentFileRow, agentFileFixture, agentFilesArea } from "@/test/fake-api/agent-files";
import { advanceRequest, requestsArea } from "@/test/fake-api/requests";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/notas/skill-1",
}));

vi.mock("@/lib/speech/use-speech-recognition", () => ({
  useSpeechRecognition: () => ({ supported: false, listening: false, interim: "", error: null, start: vi.fn(), stop: vi.fn() }),
}));

// O acompanhamento do pedido relê a cada batida: o intervalo vai para 1 ms nos testes.
vi.mock("@/lib/tasks/agent-request-model", async (original) => ({
  ...(await original<typeof import("@/lib/tasks/agent-request-model")>()),
  AGENT_REQUEST_POLL_MS: 1,
}));

// A tela troca o authedFetch pela API falsa: a rede inteira passa por ela.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { NoteDetailScreen } = await import("./NoteDetailScreen");

const SKILL = "hermes/skills/pesquisa/SKILL.md";
const TEXT = "---\ndescription: Pesquisa na web\n---\n# Pesquisa\n\nPasso 1: buscar fontes";
const TEXT_EDITED = "---\ndescription: Pesquisa na web\n---\n# Pesquisa\n\nPasso 1: ler o contrato";
const FIELD = "Pedir ao agente uma edição neste arquivo";

let api: FakeApi;

function install({ owner }: { owner: boolean }) {
  api = createFakeApi({
    areas: [artifactsArea, agentFilesArea({ owner }), requestsArea()],
    seed: {
      agentFiles: [agentFileFixture({ path: SKILL, text: TEXT })],
      artifacts: [
        artifactFixture({
          id: "skill-1",
          name: "Pesquisa",
          type: "skill",
          data: { path: SKILL, hash: "1f2e3d4c".padEnd(64, "0"), missing: false, description: "Pesquisa na web" },
        }),
      ],
    },
  });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-14T10:00:00-03:00"));
});

function editCall() {
  return api.calls.find((call) => call.pathname === "/api/ai/config/edit-request");
}

/** O pedido que o campo abriu: a API falsa guarda os pedidos em `requests`. */
function openedRequest(): string {
  const [id] = [...api.store.table<RequestDto>("requests").keys()];
  if (!id) throw new Error("O campo ainda não abriu pedido.");
  return id;
}

async function sendRequest(text: string) {
  fireEvent.change(await screen.findByRole("textbox", { name: FIELD }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar pedido" }));
}

test("o dono manda o pedido: o campo acompanha o andamento, mostra a resposta e relê o arquivo", async () => {
  install({ owner: true });
  render(<NoteDetailScreen userId="user-1" noteId="skill-1" />);

  await sendRequest("Troque o passo 1 por ler o contrato");
  await waitFor(() => expect(editCall()?.body).toEqual({
    path: SKILL,
    request: "Troque o passo 1 por ler o contrato",
    clientMessageId: expect.any(String),
  }));

  await waitFor(() => openedRequest());
  advanceRequest(api, openedRequest(), { status: "running", progress: "Lendo o arquivo…" });
  expect(await screen.findByText("Lendo o arquivo…")).toBeInTheDocument();

  // O agente editou o arquivo e terminou: a tela mostra a resposta e relê o texto atual.
  api.store.table<AgentFileRow>("agentFiles").set(SKILL, { id: SKILL, path: SKILL, text: TEXT_EDITED, missing: false });
  advanceRequest(api, openedRequest(), { status: "completed", message: "Troquei o passo 1." });
  expect(await screen.findByText("Troquei o passo 1.")).toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText("Texto do arquivo").textContent).toContain("ler o contrato"));
  expect(api.calls.filter((call) => call.pathname === "/api/ai/config/file").length).toBeGreaterThan(1);
});

test("um pedido que falha mostra o motivo traduzido pelo código", async () => {
  install({ owner: true });
  render(<NoteDetailScreen userId="user-1" noteId="skill-1" />);

  await sendRequest("Troque o passo 1");
  await waitFor(() => openedRequest());
  advanceRequest(api, openedRequest(), { status: "failed", errorCode: "unavailable" });
  expect(await screen.findByText(agentFailureText("unavailable"))).toBeInTheDocument();
});

test.each([
  ["cancelled", "Pedido cancelado"],
  ["interrupted", "Pedido interrompido"],
] as const)("um pedido %s diz %s", async (status, text) => {
  install({ owner: true });
  render(<NoteDetailScreen userId="user-1" noteId="skill-1" />);

  await sendRequest("Troque o passo 1");
  await waitFor(() => openedRequest());
  advanceRequest(api, openedRequest(), { status, errorCode: "cancelled" });
  expect(await screen.findByText(text)).toBeInTheDocument();
});

test("com o arquivo fora da pasta do servidor, o envio diz isso e o campo some", async () => {
  install({ owner: true });
  render(<NoteDetailScreen userId="user-1" noteId="skill-1" />);

  await screen.findByRole("textbox", { name: FIELD });
  api.failNext("POST", "/api/ai/config/edit-request", 404);
  await sendRequest("Troque o passo 1");
  expect(await screen.findByText("Este arquivo não foi encontrado neste servidor.")).toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: FIELD })).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("quem não é o dono não recebe o campo", async () => {
  install({ owner: false });
  render(<NoteDetailScreen userId="user-1" noteId="skill-1" />);

  await screen.findByRole("article", { name: "Arquivo do agente" });
  // Depois que a leitura do texto responde 403, o campo não está mais na tela.
  await waitFor(() => expect(screen.queryByText("Lendo o arquivo…")).not.toBeInTheDocument());
  expect(screen.queryByRole("textbox", { name: FIELD })).not.toBeInTheDocument();
});

test("um pedido recusado por dado sensível deixa o texto no campo e diz o tipo do dado", async () => {
  install({ owner: true });
  render(<NoteDetailScreen userId="user-1" noteId="skill-1" />);
  await screen.findByRole("textbox", { name: FIELD });
  api.failNext("POST", "/api/ai/config/edit-request", 400, "sensitive_data", sensitiveDataText("api_key"));
  await sendRequest("guarde a chave no passo 1");

  expect(await screen.findByText(sensitiveDataText("api_key"))).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: FIELD })).toHaveValue("guarde a chave no passo 1");
});

test("a recusa do worker no arquivo devolve o texto ao campo", async () => {
  install({ owner: true });
  render(<NoteDetailScreen userId="user-1" noteId="skill-1" />);
  await sendRequest("guarde o PIN no passo 1");
  await waitFor(() => openedRequest());
  advanceRequest(api, openedRequest(), { status: "failed", errorCode: "sensitive_data", message: sensitiveDataText("pin") });

  expect(await screen.findByText(sensitiveDataText("pin"))).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("textbox", { name: FIELD })).toHaveValue("guarde o PIN no passo 1"));
});

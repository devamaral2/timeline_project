import { createTaskInputSchema, dailyReadingInputSchema, transcriptionRequestInputSchema } from "@repo/contracts/schemas";
import { expect, test } from "vitest";
import { ApiError } from "./api";
import type { Captured } from "./capture";
import { type Draft, afterSaving, draftOf, readingInputOf, taskInputOf, transcriptionInputOf, withTags } from "./draft";
import { savedToast } from "./messages";
import { saveDraft } from "./save";

const BASE = "https://candeia.example";
const article: Captured = {
  kind: "article", url: "https://jornal.example/a", title: "Juros caem", markdown: "Texto.", siteName: "Jornal",
  metadata: { author: "Ana Lima", publishedOn: "2026-12-30", summary: "O corte." },
};
const video: Captured = { kind: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Entrevista", metadata: { author: "AntiCast" } };
const task = { name: "Ler: Juros caem", startsAt: "", projectId: "" };
const reading = { taskId: "t1", artifactId: "a1", taskCreated: false, artifactCreated: true };
const draft = (content: Captured, changes: Partial<Draft> = {}): Draft => ({ ...draftOf(content, content.url, "k1"), ...changes });
const link = (taskId: string) => `${BASE}/u1/tarefas/${taskId}`;

/** Um `fetch` que responde na ordem dada e anota o caminho, a chave e o corpo. */
function api(...responses: Array<[status: number, body: unknown]>) {
  const calls: Array<{ method: string; path: string; key: string | null; body: unknown }> = [];
  const fetchImpl = (async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({
      method: init.method ?? "GET", path: new URL(String(url)).pathname, key: new Headers(init.headers).get("idempotency-key"),
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
    });
    const [status, body] = responses.shift() ?? [599, null];
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

test("o que a aba manda cabe no contrato, que recusa campo que não conhece", () => {
  const edited = draft(article, { title: "  Juros \n em queda ", tags: ["economia"], summary: "" });
  const input = readingInputOf(edited);
  expect(dailyReadingInputSchema.parse(input)).toEqual(input);
  expect(input).toEqual({
    url: article.url, title: "Juros em queda", markdown: "Texto.", siteName: "Jornal", tags: ["economia"],
    metadata: { author: "Ana Lima", publishedOn: "2026-12-30" },
  });

  const request = transcriptionInputOf(draft(video));
  expect(transcriptionRequestInputSchema.parse(request)).toEqual(request);
  expect(request).toEqual({ url: video.url, title: "Entrevista", tags: [], metadata: { author: "AntiCast" } });

  const created = taskInputOf(edited, { ...task, startsAt: "2027-01-03T09:30", projectId: "p1" }, "a1");
  expect(createTaskInputSchema.parse(created)).toEqual(created);
  expect(created).toEqual({
    name: "Ler: Juros caem", status: "todo", artifactIds: ["a1"], projectId: "p1", startedAt: new Date("2027-01-03T09:30").toISOString(),
  });
});

test("apagar todos os metadados os apaga; uma página lida sem nenhum não mexe nos guardados", () => {
  expect(readingInputOf(draft(article, { author: "", publishedOn: "", summary: "" })).metadata).toEqual({});
  expect(transcriptionInputOf(draft({ kind: "video", url: video.url }))).toEqual({ url: video.url, tags: [] });
});

test("as tags entram em minúsculas, separadas por vírgula, sem # nem repetidas", () => {
  expect(withTags(["economia"], " #Juros, economia ,, Banco Central")).toEqual(["economia", "juros", "banco central"]);
});

test("sem tarefa própria, só a página é guardada", async () => {
  const { fetchImpl, calls } = api([201, reading]);
  const saved = await saveDraft(BASE, draft(article), fetchImpl);
  expect(calls.map(({ path }) => path)).toEqual(["/api/tasks/daily-reading"]);
  expect(savedToast(draft(article), saved, link)).toEqual({
    tone: "success", title: "Página guardada na Leitura diária", link: { href: link("t1"), label: "Abrir a Leitura diária" },
  });
});

test("com tarefa, ela nasce com o artefato guardado e o aviso leva a ela", async () => {
  const { fetchImpl, calls } = api([201, { requestId: "r1", taskId: "t1", artifactId: "a1", created: true }], [201, { taskId: "t2" }]);
  const withTask = draft(video, { task: { ...task, name: "Assistir" } });
  const saved = await saveDraft(BASE, withTask, fetchImpl);
  expect(calls.map(({ path, key }) => [path, key])).toEqual([["/api/tasks/transcription-requests", null], ["/api/tasks", "k1"]]);
  expect(calls[1]?.body).toEqual({ name: "Assistir", status: "todo", artifactIds: ["a1"] });
  expect(savedToast(withTask, saved, link)).toEqual({
    tone: "success",
    title: "Vídeo na fila de transcrição",
    detail: "O texto aparece no artefato quando o seu computador terminar. Tarefa criada: Assistir.",
    link: { href: link("t2"), label: "Abrir a tarefa" },
  });
});

test("se só a tarefa falha, o artefato fica e a nova tentativa cria só a tarefa", async () => {
  const withTask = draft(article, { task });
  const first = await saveDraft(BASE, withTask, api([201, reading], [500, {}]).fetchImpl);
  expect(first).toMatchObject({ artifactId: "a1", taskError: new ApiError(500) });
  expect(savedToast(withTask, first, link)).toMatchObject({ tone: "error", title: "Guardado, mas a tarefa não foi criada" });

  const retry = api([201, { taskId: "t2" }]);
  const second = await saveDraft(BASE, { ...withTask, savedArtifactId: first.artifactId }, retry.fetchImpl);
  expect(retry.calls.map(({ path }) => path)).toEqual(["/api/tasks"]);
  expect(savedToast(withTask, second, link)).toMatchObject({ tone: "success", title: "Tarefa criada", link: { href: link("t2") } });
});

test("depois de guardar, o que foi editado fica para a próxima vez, sem repetir a tarefa", () => {
  const edited = draft(article, { title: "Meu título", tags: ["a"], summary: "Meu resumo", task, savedArtifactId: "a1" });
  const next = afterSaving(edited, "a1", "k2");
  expect(next).toMatchObject({ id: "k2", title: "Meu título", tags: ["a"], summary: "Meu resumo", task: null, saved: { artifactId: "a1", title: "Meu título" } });
  expect(next).not.toHaveProperty("savedArtifactId");
});

test("atualizar um vídeo guardado troca as tags e os metadados no lugar, sem pedir outra transcrição", async () => {
  const before = draft(video, { tags: ["rádio", "juros"], summary: "O episódio." });
  const again = { ...afterSaving(before, "a1"), tags: ["juros"], author: "", summary: "" };
  const artifact = { type: "youtube_transcript", revision: 4, data: { body: "Texto pronto.", metadata: { summary: "O episódio." } } };
  const { fetchImpl, calls } = api([200, artifact], [204, null]);
  const saved = await saveDraft(BASE, again, fetchImpl);
  expect(calls.map(({ method, path }) => [method, path])).toEqual([["GET", "/api/artifacts/a1"], ["PATCH", "/api/artifacts/a1"]]);
  // O nome não mudou na aba: o que a pessoa deu no app fica.
  expect(calls[1]?.body).toEqual({ tags: ["juros"], type: "youtube_transcript", data: { body: "Texto pronto.", metadata: {} }, expectedRevision: 4 });
  expect(savedToast(again, saved, link)).toEqual({ tone: "success", title: "Vídeo atualizado", detail: "A transcrição não mudou." });
});

test("atualizar uma página tira a tag que saiu da aba antes de guardar o texto de novo", async () => {
  const again = { ...afterSaving(draft(article, { tags: ["a", "b"] }), "a1"), title: "Outro título", tags: ["a"] };
  const { fetchImpl, calls } = api([200, { type: "web_page", revision: 1, data: { body: "x" } }], [204, null], [200, reading]);
  await saveDraft(BASE, again, fetchImpl);
  expect(calls.map(({ method, path }) => [method, path])).toEqual([
    ["GET", "/api/artifacts/a1"], ["PATCH", "/api/artifacts/a1"], ["POST", "/api/tasks/daily-reading"],
  ]);
  expect(calls[1]?.body).toMatchObject({ name: "Outro título", tags: ["a"] });
});

test("se o artefato guardado foi apagado, atualizar guarda de novo", async () => {
  const { fetchImpl, calls } = api([404, {}], [201, { requestId: "r2", taskId: "t1", artifactId: "a2", created: true }]);
  const saved = await saveDraft(BASE, afterSaving(draft(video), "a1"), fetchImpl);
  expect(saved.artifactId).toBe("a2");
  expect(calls[1]?.path).toBe("/api/tasks/transcription-requests");
});

test("se guardar falha, a tarefa nem é pedida", async () => {
  const { fetchImpl, calls } = api([500, {}]);
  await expect(saveDraft(BASE, draft(article, { task }), fetchImpl)).rejects.toMatchObject({ status: 500 });
  expect(calls).toHaveLength(1);
});

test("o aviso distingue o que já existia, o link sem texto e o vídeo já pedido", () => {
  const again = { artifactId: "a1", reading: { taskId: "t1", taskCreated: false, artifactCreated: false } };
  expect(savedToast(draft(article), again, () => undefined)).toEqual({ tone: "success", title: "Página atualizada na Leitura diária" });
  expect(savedToast(draft(video), again, () => undefined).title).toBe("Este vídeo já está na fila");
  const fresh = { artifactId: "a1", reading: { taskId: "t1", taskCreated: true, artifactCreated: true } };
  expect(savedToast(draft({ kind: "link", url: "https://app.example", title: "App", markdown: "https://app.example" }), fresh, () => undefined)).toEqual({
    tone: "success",
    title: "Link guardado na Leitura diária",
    detail: "Não havia um texto principal nesta página: ficou só o endereço. A Leitura diária de hoje foi criada agora.",
  });
});

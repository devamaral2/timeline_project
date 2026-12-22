import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type JobContext, type JobHandler, RunCancelledError, RunFailedError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, systemSeenBy, type TempAgentsDatabase } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { Artifact } from "@repo/domain";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fixedPerson } from "../model-choice/testing";
import { AGENT_FILE_EDIT_KIND, createAgentFileEditHandler } from "./agent-file-edit";

/**
 * O handler `agent-file-edit` sobre bancos de verdade (`agents.db` e `app.db` temporarios), uma pasta `AGENT_FILES_DIR` de verdade
 * e o modelo roteirizado do pi: o modelo le o arquivo, avalia o impacto e edita (ou recusa); o arquivo muda com backup, a execucao
 * registra o artefato tocado, o andamento e o custo.
 */
const OWNER = "owner-1";
const CAFE = "hermes/skills/cafe/SKILL.md";
const REVISOR = "hermes/agents/revisor.md";
const CAFE_TEXT = "---\nname: cafe\ndescription: Faz o cafe\n---\n# Cafe\nSirva sempre quente.\n";
const CAFE_NEW = "---\nname: cafe\ndescription: Faz o cafe\n---\n# Cafe\nSirva sempre quente e com leite.\n";

let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let faux: Awaited<ReturnType<typeof createFauxModel>>;
let dir: string;
let artifacts: SqliteArtifactRepository;

beforeAll(async () => {
  app = await createSqliteTestContext();
  artifacts = new SqliteArtifactRepository(app.db);
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { retryDelayMs: () => 0 });
  faux = await createFauxModel();
  dir = await mkdtemp(join(tmpdir(), "agent-file-edit-"));
  await put(CAFE, CAFE_TEXT);
  await put(REVISOR, "---\nname: revisor\ndescription: Revisa tudo\n---\n# Revisor\nUse a skill cafe.\n");
});
afterEach(async () => {
  temp.cleanup();
  await rm(dir, { recursive: true, force: true });
});

async function put(path: string, text: string) {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), text);
}
const fileText = (path: string) => readFile(join(dir, path), "utf8");
const backupsOf = async (path: string) => readdir(join(dir, ".backups", path)).catch(() => [] as string[]);

/** O artefato que a API mantem por arquivo (o reconciliador): aponta para o caminho, nunca guarda o texto. */
async function fileArtifact(path: string, type: "skill" | "agent" = "skill") {
  return artifacts.save(Artifact.create({ userId: OWNER, type, name: path.split("/").at(-2) ?? "x", data: { path, hash: "0".repeat(64), missing: false }, tags: [type] }));
}

interface Accepted {
  run: Awaited<ReturnType<AgentsStore["enqueueRun"]>>["run"];
  job: Awaited<ReturnType<AgentsStore["jobs"]["claim"]>>[number];
  fence: { jobId: string; fencingToken: number };
}

async function accept(payload: Record<string, string> = { path: CAFE, request: "Sirva com leite" }, userId = OWNER): Promise<Accepted> {
  const { run } = await store.enqueueRun({ userId, kind: AGENT_FILE_EDIT_KIND, payload });
  return claim(run);
}
async function claim(run: Accepted["run"]): Promise<Accepted> {
  const [job] = await store.jobs.claim([AGENT_FILE_EDIT_KIND], 1);
  if (!job) throw new Error("no job claimed");
  return { run, job, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

const handler = (extra: Partial<Parameters<typeof createAgentFileEditHandler>[0]> = {}): JobHandler =>
  createAgentFileEditHandler({
    appDatabase: app.database,
    // O provedor `openrouter` e do catalogo: e ele que o handler registra em `usage`.
    ...fixedPerson({ provider: "openrouter", model: "faux", resolveModel: async () => faux }),
    filesDir: () => dir,
    // O papel vem do auth (#461): so quem administra edita a configuracao do agente.
    isAdmin: async (userId) => userId === OWNER,
    ...extra,
  });
const context = (accepted: Accepted, signal = new AbortController().signal): JobContext => ({ store, ...accepted, signal });
const updatesOf = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type).map((entry) => entry.payload);

const call = (name: string, args: Record<string, string>, id: string) => faux.ai.fauxToolCall(name, args, { id });
const reads = () => faux.ai.fauxAssistantMessage([call("read_agent_file", { path: CAFE }, "call-read")]);
const edits = (text = CAFE_NEW, id = "call-edit") => faux.ai.fauxAssistantMessage([call("edit_agent_file", { path: CAFE, text }, id)]);
const says = (text: string) => faux.ai.fauxAssistantMessage(text);

describe("o pedido de edicao vira uma execucao que edita o arquivo", () => {
  test("le, edita com backup, registra o artefato tocado, o andamento e o custo, e devolve o que mudou", async () => {
    const artifact = await fileArtifact(CAFE);
    faux.faux.setResponses([reads(), edits(), says("Acrescentei o leite na regra do cafe.")]);
    const accepted = await accept();

    const result = await handler()(context(accepted));

    expect(await fileText(CAFE)).toBe(CAFE_NEW);
    const backups = await backupsOf(CAFE);
    expect(backups).toHaveLength(1);
    expect(await readFile(join(dir, ".backups", CAFE, backups[0] as string), "utf8")).toBe(CAFE_TEXT);
    expect(result).toEqual({ outcome: "edited", path: CAFE, text: "Acrescentei o leite na regra do cafe." });

    const [touched] = await updatesOf(accepted.run.id, "entity.touched");
    expect(touched).toEqual({ kind: "artifact", id: artifact.id, artifactType: "skill", operation: "update", linkedTo: [] });
    expect(parseAgentRunUpdateData("entity.touched", touched)?.success).toBe(true);
    const [progress] = await updatesOf(accepted.run.id, "progress");
    expect(progress).toEqual({ text: "Avaliando o impacto da mudanca" });
    const [usage] = await updatesOf(accepted.run.id, "usage");
    expect(parseAgentRunUpdateData("usage", usage)?.success).toBe(true);
    expect(usage).toMatchObject({ provider: "openrouter", model: "faux" });
  });

  test("o agente recebe a instrucao do ADR 0005: avaliar o impacto antes de editar e nao editar se comprometer o fluxo", async () => {
    const seen: { text: string; tools: string[] }[] = [];
    faux.faux.setResponses([
      (ctx: Parameters<typeof systemSeenBy>[0]) => {
        seen.push(systemSeenBy(ctx));
        return says("Nada a fazer.");
      },
    ]);

    await handler()(context(await accept()));

    const [{ text: prompt, tools } = { text: "", tools: [] }] = seen;
    expect(tools).toEqual(["edit_agent_file", "list_agent_files", "read_agent_file"]);
    expect(prompt).toContain("evaluate the impact");
    expect(prompt).toContain("do NOT edit");
    expect(prompt).toMatch(/compromise the flow/);
  });

  test("a mensagem do modelo e o pedido do dono para o arquivo do alvo", async () => {
    const seen: string[] = [];
    faux.faux.setResponses([
      (ctx: { messages: { role: string; content: unknown }[] }) => {
        seen.push(JSON.stringify(ctx.messages.filter((message) => message.role === "user")));
        return says("ok");
      },
    ]);

    await handler()(context(await accept({ path: CAFE, request: "Sirva com leite" })));

    expect(seen[0]).toContain(CAFE);
    expect(seen[0]).toContain("Sirva com leite");
  });

  test("se o modelo avalia que compromete o fluxo e nao edita, o arquivo e o artefato ficam como estavam e o resultado diz que recusou", async () => {
    await fileArtifact(CAFE);
    faux.faux.setResponses([reads(), says("Nao editei: o revisor depende dessa regra.")]);
    const accepted = await accept({ path: CAFE, request: "Apague a regra de servir quente" });

    const result = await handler()(context(accepted));

    expect(result).toEqual({ outcome: "declined", path: CAFE, text: "Nao editei: o revisor depende dessa regra." });
    expect(await fileText(CAFE)).toBe(CAFE_TEXT);
    expect(await backupsOf(CAFE)).toEqual([]);
    expect(await updatesOf(accepted.run.id, "entity.touched")).toEqual([]);
  });

  test("a edicao de um agente toca o artefato do tipo agent", async () => {
    const artifact = await fileArtifact(REVISOR, "agent");
    const novo = "---\nname: revisor\ndescription: Revisa tudo\n---\n# Revisor\nUse a skill cafe e a skill chá.\n";
    faux.faux.setResponses([faux.ai.fauxAssistantMessage([call("edit_agent_file", { path: REVISOR, text: novo }, "c1")]), says("Pronto.")]);
    const accepted = await accept({ path: REVISOR, request: "Mencione a skill chá" });

    await handler()(context(accepted));

    expect(await fileText(REVISOR)).toBe(novo);
    const [touched] = await updatesOf(accepted.run.id, "entity.touched");
    expect(touched).toMatchObject({ kind: "artifact", id: artifact.id, artifactType: "agent", operation: "update" });
  });

  test("sem o artefato do arquivo ainda (o reconciliador da API ainda nao rodou), o arquivo muda e nada se registra como tocado", async () => {
    faux.faux.setResponses([edits(), says("Pronto.")]);
    const accepted = await accept();

    const result = await handler()(context(accepted));

    expect(result).toMatchObject({ outcome: "edited" });
    expect(await updatesOf(accepted.run.id, "entity.touched")).toEqual([]);
  });
});

describe("o texto que o modelo manda nunca sai da regra", () => {
  test("a edicao de um arquivo que nao e o alvo, ou fora da pasta, e recusada pela ferramenta e o modelo responde", async () => {
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage([call("edit_agent_file", { path: "../../etc/passwd", text: "x" }, "c1")]),
      faux.ai.fauxAssistantMessage([call("edit_agent_file", { path: REVISOR, text: "x" }, "c2")]),
      says("Nao consegui."),
    ]);

    const result = await handler()(context(await accept()));

    expect(result).toMatchObject({ outcome: "declined" });
    expect(await fileText(CAFE)).toBe(CAFE_TEXT);
    expect(await fileText(REVISOR)).toContain("# Revisor");
  });
});

describe("o que impede a execucao de comecar", () => {
  test("o payload invalido falha sem nova tentativa e sem chamar o modelo", async () => {
    faux.faux.setResponses([]);
    const accepted = await accept({ path: CAFE });

    await expect(handler()(context(accepted))).rejects.toMatchObject({ retryable: false });
  });

  test("so quem administra edita: outro usuario falha sem nova tentativa e o arquivo nao muda", async () => {
    faux.faux.setResponses([edits(), says("x")]);
    const accepted = await accept(undefined, "intruso");

    await expect(handler()(context(accepted))).rejects.toThrow(/administr/);
    await expect(handler()(context(accepted))).rejects.toMatchObject({ retryable: false });
    expect(await fileText(CAFE)).toBe(CAFE_TEXT);
  });

  test("sem a pergunta ao auth ninguem edita, nem a pessoa do pedido", async () => {
    faux.faux.setResponses([edits(), says("x")]);

    await expect(handler({ isAdmin: undefined })(context(await accept()))).rejects.toMatchObject({ retryable: false });
    expect(await fileText(CAFE)).toBe(CAFE_TEXT);
  });

  test("sem AGENT_FILES_DIR a execucao falha com a razao e sem nova tentativa", async () => {
    await expect(handler({ filesDir: () => undefined })(context(await accept()))).rejects.toThrow(/AGENT_FILES_DIR/);
  });

  test.each([["um arquivo que a pasta nao acompanha", "hermes/skills/nova/SKILL.md"], ["um caminho com ..", "../../etc/passwd"], ["um caminho absoluto", "/etc/passwd"]])(
    "%s falha sem nova tentativa, sem chamar o modelo e sem criar nada",
    async (_what, path) => {
      faux.faux.setResponses([]);
      const accepted = await accept({ path, request: "qualquer" });

      await expect(handler()(context(accepted))).rejects.toMatchObject({ retryable: false });
      expect(await readdir(join(dir, "hermes/skills"))).toEqual(["cafe"]);
    },
  );

  test("sem modelo configurado a execucao falha sem nova tentativa", async () => {
    const error = await handler(fixedPerson({}))(context(await accept())).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RunFailedError);
    expect(error).toMatchObject({ retryable: false });
  });
});

describe("cancelar e repetir", () => {
  test("cancelada antes de o modelo agir, a execucao nao edita nada", async () => {
    faux.faux.setResponses([edits(), says("x")]);
    const controller = new AbortController();
    controller.abort(new RunCancelledError());

    await expect(handler()(context(await accept(), controller.signal))).rejects.toBeInstanceOf(RunCancelledError);

    expect(await fileText(CAFE)).toBe(CAFE_TEXT);
    expect(await backupsOf(CAFE)).toEqual([]);
  });

  test("a mesma execucao repetida (o job que se repete depois de gravar) nao chama o modelo, nao edita e nao duplica o registro", async () => {
    await fileArtifact(CAFE);
    faux.faux.setResponses([edits(), says("Acrescentei o leite.")]);
    const accepted = await accept();
    await handler()(context(accepted));
    faux.faux.setResponses([]);

    // O job que volta traz a execucao como esta agora (com os metadados da primeira tentativa), como o worker a le ao pegar o job.
    const again = await handler()(context({ ...accepted, run: (await store.runs.get(accepted.run.id)) ?? accepted.run }));

    expect(again).toMatchObject({ outcome: "edited", path: CAFE });
    expect(await fileText(CAFE)).toBe(CAFE_NEW);
    expect(await backupsOf(CAFE)).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "entity.touched")).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "progress")).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "usage")).toHaveLength(1);
  });

  test("a nova tentativa depois de uma queda no meio retoma da transcricao: a edicao ja feita nao se repete nem ganha outro backup", async () => {
    await fileArtifact(CAFE);
    // Primeira tentativa: a ferramenta edita e a chamada seguinte ao modelo cai.
    faux.faux.setResponses([edits(), faux.ai.fauxAssistantMessage([], { stopReason: "error", errorMessage: "queda do provedor" })]);
    const first = await accept();
    await expect(handler()(context(first))).rejects.toBeInstanceOf(RunFailedError);
    expect(await backupsOf(CAFE)).toHaveLength(1);
    await store.jobs.complete(first.fence, { status: "failed", error: "queda do provedor", retryable: true });

    // Segunda tentativa (outro job da mesma execucao): o modelo, sem lembrar, edita de novo com o mesmo texto e conclui.
    faux.faux.setResponses([edits(CAFE_NEW, "call-edit-2"), says("Acrescentei o leite.")]);
    const second = await claim((await store.runs.get(first.run.id)) ?? first.run);
    const result = await handler()(context(second));

    expect(result).toMatchObject({ outcome: "edited" });
    expect(await fileText(CAFE)).toBe(CAFE_NEW);
    expect(await backupsOf(CAFE)).toHaveLength(1);
    expect(await updatesOf(first.run.id, "entity.touched")).toHaveLength(1);
  });
});

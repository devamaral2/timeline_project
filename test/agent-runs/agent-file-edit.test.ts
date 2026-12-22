import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { AGENT_FILE_EDIT_KIND } from "../../apps/worker/src/agents/agent-file-edit/agent-file-edit";
import { type ApiWorkerSeam, type RunDto, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * O handler `agent-file-edit` de ponta a ponta na costura "API + worker": a API de verdade (com o servico das skills e dos
 * agentes e o reconciliador de artefatos ligados a `AGENT_FILES_DIR`) e o worker de verdade (outro servico sobre a mesma pasta)
 * no mesmo processo. A execucao entra no agents.db (a rota `POST /api/ai/config/edit-request` e do S21), o worker a pega, o
 * modelo roteirizado le o arquivo e o edita, e a API enxerga o resultado: o texto novo, o backup, o artefato em dia e as
 * atualizacoes da execucao. Quem administra (`SEAM_ADMIN`) e a pasta sao os da API de teste (`AGENT_FILES_DIR`), que o
 * worker no mesmo processo le do ambiente.
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
const OWNER = "seam-owner";
let counter = 0;

beforeAll(async () => {
  seam = await startApiWorkerSeam();
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  agents?.database.close();
  await seam?.close();
});

const call = <T = unknown>(userId: string, method: string, path: string, body?: unknown) => seam.call<T>(userId, method, path, body);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const skillText = (name: string, rule: string) => `---\nname: ${name}\ndescription: Skill ${name}\n---\n# ${name}\n${rule}\n`;

/** Uma skill nova na pasta, e espera a API le-la e criar o artefato que aponta para ela (o reconciliador). */
async function newSkill() {
  counter += 1;
  const name = `skill-${counter}-${Date.now()}`;
  const path = `hermes/skills/${name}/SKILL.md`;
  const text = skillText(name, "Sirva sempre quente.");
  mkdirSync(join(seam.dir, "hermes/skills", name), { recursive: true });
  writeFileSync(join(seam.dir, path), text);
  // Quem administra ganha os artefatos na requisicao que faz (#461): qualquer uma, a listagem aqui.
  await call(OWNER, "GET", "/api/ai/config");
  let artifactId = "";
  await until(
    async () => {
      const rows = (await seam.appDb.query<{ id: string; data: string }>("SELECT id, data FROM artifacts WHERE user_id = $1 AND type = 'skill'", [OWNER])).rows;
      artifactId = rows.find((row) => (JSON.parse(row.data) as { path: string }).path === path)?.id ?? "";
      return artifactId !== "";
    },
    20_000,
    "a API criar o artefato da skill",
  );
  return { name, path, text, artifactId, next: skillText(name, "Sirva sempre quente e com leite.") };
}

const accept = async (userId: string, path: string, request = "Acrescente o leite") =>
  (await agents.enqueueRun({ userId, kind: AGENT_FILE_EDIT_KIND, payload: { path, request } })).run;
const onDisk = (path: string) => readFileSync(join(seam.dir, path), "utf8");
const backupsOnDisk = (path: string) => {
  try {
    return readdirSync(join(seam.dir, ".backups", path));
  } catch {
    return [];
  }
};
const updatesOfType = async (userId: string, runId: string, type: string) =>
  (await seam.readStream(userId, runId)).frames.filter((frame) => frame.update.type === type).map((frame) => frame.update.data);

describe("o pedido de edicao de ponta a ponta", () => {
  test("run criada, o worker a pega e edita o arquivo com backup, e a API enxerga o texto novo, o artefato em dia e as atualizacoes", async () => {
    const skill = await newSkill();
    const resolved = await createFauxModel();
    const { faux, ai } = resolved;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("read_agent_file", { path: skill.path }, { id: "c1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage([ai.fauxToolCall("edit_agent_file", { path: skill.path, text: skill.next }, { id: "c2" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Acrescentei o leite."),
    ]);
    const run = await accept(OWNER, skill.path);
    expect((await call<RunDto>(OWNER, "GET", `/api/agent-runs/${run.id}`)).json.status).toBe("queued");
    await seam.startWorker({ resolved });

    const detail = await seam.finished(OWNER, run.id);

    expect(detail.status).toBe("succeeded");
    expect(onDisk(skill.path)).toBe(skill.next);
    const backups = backupsOnDisk(skill.path);
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(seam.dir, ".backups", skill.path, backups[0] as string), "utf8")).toBe(skill.text);

    // O que a API serve (as rotas de leitura continuam nela): o servico dela le a pasta de tempos em tempos.
    await until(async () => (await call<{ text: string }>(OWNER, "GET", `/api/ai/config/file?path=${encodeURIComponent(skill.path)}`)).json.text === skill.next, 15_000, "a API ler o texto novo");
    // O artefato que aponta para o arquivo segue o hash novo (o reconciliador da API), e o backup do worker nao foi duplicado.
    await until(
      async () => {
        const [row] = (await seam.appDb.query<{ data: string }>("SELECT data FROM artifacts WHERE id = $1", [skill.artifactId])).rows;
        return (JSON.parse(row?.data ?? "{}") as { hash?: string }).hash === sha(skill.next);
      },
      15_000,
      "o artefato seguir o arquivo",
    );
    expect(backupsOnDisk(skill.path)).toHaveLength(1);

    // As rotas de listar e restaurar continuam na API e enxergam o backup que o WORKER guardou.
    const listed = await call<{ id: string }[] | { backups: { id: string }[] }>(OWNER, "GET", `/api/ai/config/backups?path=${encodeURIComponent(skill.path)}`);
    expect(listed.status).toBe(200);
    const backupIds = (Array.isArray(listed.json) ? listed.json : listed.json.backups).map((backup) => backup.id);
    expect(backupIds).toEqual(backupsOnDisk(skill.path));
    const restored = await call(OWNER, "POST", "/api/ai/config/restore", { path: skill.path, backupId: backupIds[0] });
    expect(restored.status).toBe(201);
    // O texto de antes da edicao volta, o texto editado vira backup (a restauracao se desfaz), e o artefato segue o arquivo.
    expect(onDisk(skill.path)).toBe(skill.text);
    expect(backupsOnDisk(skill.path)).toHaveLength(2);
    const texts = backupsOnDisk(skill.path).map((id) => readFileSync(join(seam.dir, ".backups", skill.path, id), "utf8"));
    expect(texts.sort()).toEqual([skill.next, skill.text].sort());
    await until(
      async () => {
        const [row] = (await seam.appDb.query<{ data: string }>("SELECT data FROM artifacts WHERE id = $1", [skill.artifactId])).rows;
        return (JSON.parse(row?.data ?? "{}") as { hash?: string }).hash === sha(skill.text);
      },
      15_000,
      "o artefato voltar ao hash do texto restaurado",
    );
    expect(backupsOnDisk(skill.path)).toHaveLength(2);

    const types = (await seam.readStream(OWNER, run.id)).frames.map((frame) => frame.update.type);
    expect(types).toEqual(expect.arrayContaining(["progress", "entity.touched", "run.finished"]));
    const [touched] = await updatesOfType(OWNER, run.id, "entity.touched");
    expect(touched).toMatchObject({ kind: "artifact", id: skill.artifactId, artifactType: "skill", operation: "update", linkedTo: [] });
    expect(parseAgentRunUpdateData("entity.touched", touched)?.success).toBe(true);
    expect(await updatesOfType(OWNER, run.id, "progress")).toEqual([{ text: "Avaliando o impacto da mudanca" }]);
    expect((await agents.runs.get(run.id))?.result).toEqual({ outcome: "edited", path: skill.path, text: "Acrescentei o leite." });
  });

  test("quando o modelo avalia o impacto e recusa, o arquivo e o artefato ficam como estavam", async () => {
    const skill = await newSkill();
    const resolved = await createFauxModel();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("Nao editei: o revisor depende dessa regra.")]);
    const run = await accept(OWNER, skill.path, "Apague a regra");
    await seam.startWorker({ resolved });

    const detail = await seam.finished(OWNER, run.id);

    expect(detail.status).toBe("succeeded");
    expect(onDisk(skill.path)).toBe(skill.text);
    expect(backupsOnDisk(skill.path)).toEqual([]);
    expect(await updatesOfType(OWNER, run.id, "entity.touched")).toEqual([]);
    expect((await agents.runs.get(run.id))?.result).toMatchObject({ outcome: "declined" });
  });

  test("outro usuario que nao e o dono nao edita: a execucao falha e o arquivo nao muda", async () => {
    const skill = await newSkill();
    const resolved = await createFauxModel();
    resolved.faux.setResponses([
      resolved.ai.fauxAssistantMessage([resolved.ai.fauxToolCall("edit_agent_file", { path: skill.path, text: skill.next }, { id: "c1" })], { stopReason: "toolUse" }),
    ]);
    const run = await accept("intruso", skill.path);
    await seam.startWorker({ resolved });

    const detail = await seam.finished("intruso", run.id);

    expect(detail.status).toBe("failed");
    expect(onDisk(skill.path)).toBe(skill.text);
  });
});

describe("cancelar e repetir", () => {
  test("cancelar no meio da resposta do modelo, antes de a ferramenta rodar, nao edita o arquivo", async () => {
    const skill = await newSkill();
    // Um modelo lento: o texto sai devagar e, no fim, vem a chamada da edicao. Cancelada no meio, ela nunca roda.
    const resolved = await createFauxModel({ tokensPerSecond: 8 });
    resolved.faux.setResponses([
      resolved.ai.fauxAssistantMessage(
        [resolved.ai.fauxText("palavra ".repeat(400)), resolved.ai.fauxToolCall("edit_agent_file", { path: skill.path, text: skill.next }, { id: "c1" })],
        { stopReason: "toolUse" },
      ),
    ]);
    const run = await accept(OWNER, skill.path);
    await seam.startWorker({ resolved });
    await until(async () => (await call<RunDto>(OWNER, "GET", `/api/agent-runs/${run.id}`)).json.status === "running", 15_000, "a execucao rodar");

    const cancel = await call<{ outcome: string }>(OWNER, "POST", `/api/agent-runs/${run.id}/cancel`);
    expect(cancel.json.outcome).toBe("requested");
    const detail = await seam.finished(OWNER, run.id);

    expect(detail.status).toBe("cancelled");
    expect(onDisk(skill.path)).toBe(skill.text);
    expect(backupsOnDisk(skill.path)).toEqual([]);
    expect(await updatesOfType(OWNER, run.id, "entity.touched")).toEqual([]);
  });

  test("o worker que cai depois de editar e o que assume depois nao editam duas vezes: um backup, um registro de artefato tocado", async () => {
    const skill = await newSkill();
    const first = await createFauxModel({ tokensPerSecond: 8 });
    first.faux.setResponses([
      first.ai.fauxAssistantMessage([first.ai.fauxToolCall("edit_agent_file", { path: skill.path, text: skill.next }, { id: "c1" })], { stopReason: "toolUse" }),
      // Depois da edicao, a resposta final sai devagar: da tempo de o worker cair no meio dela.
      first.ai.fauxAssistantMessage("palavra ".repeat(400)),
    ]);
    const run = await accept(OWNER, skill.path);
    const workerA = await seam.startWorker({ resolved: first });
    await until(() => onDisk(skill.path) === skill.next, 15_000, "a edicao");
    await until(async () => (await agents.log.read(run.id)).some((entry) => entry.type === "tool.finished"), 15_000, "a ferramenta terminar");
    workerA.crash();

    const second = await createFauxModel();
    // O modelo que retoma recebe a transcricao da primeira tentativa (a chamada c1 e o resultado dela); mesmo assim pede a edicao
    // de novo, com o mesmo texto, e conclui.
    const seen: string[] = [];
    second.faux.setResponses([
      (context: { messages: unknown[] }) => {
        seen.push(JSON.stringify(context.messages));
        return second.ai.fauxAssistantMessage([second.ai.fauxToolCall("edit_agent_file", { path: skill.path, text: skill.next }, { id: "c2" })], { stopReason: "toolUse" });
      },
      second.ai.fauxAssistantMessage("Acrescentei o leite."),
    ]);
    await seam.startWorker({ resolved: second });
    const detail = await seam.finished(OWNER, run.id);

    expect(detail.status).toBe("succeeded");
    expect(seen[0]).toContain("c1");
    expect(seen[0]).toContain(`Changed ${skill.path}`);
    expect(onDisk(skill.path)).toBe(skill.next);
    expect(backupsOnDisk(skill.path)).toHaveLength(1);
    expect(await updatesOfType(OWNER, run.id, "entity.touched")).toHaveLength(1);
    // As duas chamadas da ferramenta (a do worker que caiu e a do que assumiu) estao no log; so uma gravou.
    expect((await updatesOfType(OWNER, run.id, "tool.started")).map((data) => (data as { toolCallId: string }).toolCallId)).toEqual(["c1", "c2"]);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { buildFit, WALK_START, zeppWalk } from "../api-core/fit/testing/fit-fixture";
import { InMemoryMailbox } from "../api-core/email/testing/in-memory-mailbox";
import { callTool, callToolFrom, ScriptedPiProvider, say } from "../infrastructure/pi/testing/scripted-pi-provider";
import { newUser, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * Os treinos do relogio pelo `.fit` (spec #321, ticket #331, ADR 0038), pela API em HTTP: o perfil `email` acha o e-mail
 * do Zepp na caixa falsa (`InMemoryMailbox`), baixa o anexo, le o `.fit` com `read_fit_file` e grava com `save_workout`. O
 * modelo e roteirizado dentro do pi; a fila e o SQLite sao de verdade. Os arquivos `.fit` sao sinteticos (ver
 * `fit-fixture.ts`): nao ha um do relogio no repositorio.
 */

const OWNER = "fit-owner";
const provider = new ScriptedPiProvider();
const mailbox = new InMemoryMailbox();
let api: ScheduledApi;

beforeAll(async () => {
  api = await startScheduledApi({ agentOwner: OWNER, pi: { configureRuntime: provider.configureRuntime, mailbox } });
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(async () => {
  await api.drain();
  await api.reset();
  provider.script();
  mailbox.reset();
});

/** Guarda um e-mail de backup do Zepp com o `.fit` anexado; devolve a referencia que `download_attachment` da. */
function zeppEmail(id: string, file: { filename: string; bytes: Uint8Array }): string {
  mailbox.add({ id, date: new Date(), from: "Zepp <noreply@zepp.example>", subject: "Backup de dados de treino", body: "Segue o treino." });
  mailbox.addAttachment(id, { id: "att-1", filename: file.filename, mimeType: "application/octet-stream", data: file.bytes });
  return `${id}:att-1`;
}

/** Cria a tarefa agendada de treinos e roda uma vez com o roteiro; devolve o pedido terminado. */
async function runImport(...replies: Parameters<ScriptedPiProvider["script"]>) {
  const taskId = await api.created(OWNER, { agent: "email", name: "Treinos do relógio", description: "Importe os treinos do relógio." });
  provider.script(...replies);
  const runId = await api.started(OWNER, taskId);
  await api.drain();
  return api.request(OWNER, runId);
}

/** O que o modelo faz num e-mail do Zepp: baixa o anexo, le o `.fit` e grava o que `read_fit_file` devolveu, sem retocar. */
const importFlow = (messageId: string) => [
  callTool("get_email", { id: messageId }),
  callTool("download_attachment", { messageId, attachmentId: "att-1" }),
  callTool("read_fit_file", { ref: `${messageId}:att-1` }),
  callToolFrom("save_workout", (results) => (JSON.parse(results.at(-1) ?? "{}") as { workout: unknown }).workout),
  say("Treino importado."),
];

const workouts = async (type = "walking_running") =>
  (await api.query<{ id: string; name: string; type: string; data: string }>("SELECT id, name, type, data FROM artifacts WHERE type = $1", [type])).rows;
const countOf = async (table: string, where = "1 = 1") =>
  Number((await api.query<{ total: number }>(`SELECT count(*) AS total FROM ${table} WHERE ${where}`)).rows[0]?.total);

describe("importar um .fit do relógio", () => {
  test("o treino nasce com o tipo e os números da sessão, as voltas e as seis posições das zonas", async () => {
    zeppEmail("zepp-1", await zeppWalk());

    const run = await runImport(...importFlow("zepp-1"));

    expect(run).toMatchObject({ status: "completed", agent: "email", message: "Treino importado." });
    const [artifact] = await workouts();
    expect(artifact?.name).toBe("Caminhada de 01/12");
    expect(JSON.parse(String(artifact?.data))).toEqual({
      activity: "walking",
      startedAt: "2026-12-01T07:15:00-03:00",
      finishedAt: "2026-12-01T07:42:00-03:00",
      durationSeconds: 1500,
      distanceMeters: 2400,
      avgSpeedKmh: 5.76,
      maxSpeedKmh: 9,
      calories: 150,
      avgHeartRateBpm: 124,
      maxHeartRateBpm: 151,
      minHeartRateBpm: 82,
      hrZoneSeconds: [30, 120, 600, 500, 200, 50],
      aerobicTrainingEffect: 3,
      anaerobicTrainingEffect: 1.5,
      trainingLoad: 41,
      steps: 3000,
      cadenceSpm: 120,
      strideLengthMeters: 0.8,
      groundContactMs: { average: 260, min: 250, max: 270 },
      verticalOscillationCm: { average: 8.5, min: 8, max: 9 },
      verticalRatioPercent: { average: 9, min: 8, max: 10 },
      splits: [
        { distanceMeters: 800, durationSeconds: 500, heartRateBpm: 118, calories: 48, cadenceSpm: 116 },
        { distanceMeters: 800, durationSeconds: 500, heartRateBpm: 126, calories: 50, cadenceSpm: 120 },
        { distanceMeters: 800, durationSeconds: 500, heartRateBpm: 128, calories: 52, cadenceSpm: 122 },
      ],
      route: [[-23.5, -46.6], [-23.501, -46.601], [-23.502, -46.602]],
      sourceFile: "Zepp20261201071500.fit",
    });
    expect(await countOf("tasks", "kind = 'training' AND name = 'Caminhada'")).toBe(1);
    expect(await countOf("task_artifact_relation", `artifact_id = '${artifact?.id}' AND relation = 'creates' AND task_id IN (SELECT id FROM tasks WHERE kind = 'training')`)).toBe(1);
  });

  test("importar o mesmo arquivo de novo não cria outro treino nem outra tarefa: o agente é avisado e não grava", async () => {
    zeppEmail("zepp-1", await zeppWalk());
    await runImport(...importFlow("zepp-1"));

    // Outro e-mail, o mesmo anexo: o nome do arquivo é a chave.
    zeppEmail("zepp-1-reenviado", await zeppWalk());
    const second = await runImport(
      callTool("download_attachment", { messageId: "zepp-1-reenviado", attachmentId: "att-1" }),
      callTool("read_fit_file", { ref: "zepp-1-reenviado:att-1" }),
      say("Esse treino já estava importado."),
    );

    expect(second).toMatchObject({ status: "completed", message: "Esse treino já estava importado." });
    expect(seen()).toContain('"alreadyImported":true');
    expect(seen()).not.toContain('"workout"');
    expect(await workouts()).toHaveLength(1);
    expect(await countOf("tasks", "kind = 'training'")).toBe(1);
  });

  test("o mesmo treino num arquivo de outro nome (a pessoa renomeou) atualiza o mesmo artefato, sem duplicar", async () => {
    zeppEmail("zepp-1", await zeppWalk());
    await runImport(...importFlow("zepp-1"));
    const renamed = { ...await zeppWalk(), filename: "Zepp20261201071500-copia.fit" };
    zeppEmail("zepp-2", renamed);

    await runImport(...importFlow("zepp-2"));

    expect(await workouts()).toHaveLength(1);
    expect(await countOf("tasks", "kind = 'training'")).toBe(1);
  });
});

/** O que o modelo viu depois da ultima ida: os resultados das ferramentas. */
const seen = () => provider.requests.at(-1)?.messages.join("\n") ?? "";

/** Roda so a leitura do arquivo e devolve o `workout` que `read_fit_file` mostrou ao modelo. */
async function readOnly(file: { filename: string; bytes: Uint8Array }): Promise<Record<string, unknown>> {
  zeppEmail("zepp-x", file);
  await runImport(
    callTool("download_attachment", { messageId: "zepp-x", attachmentId: "att-1" }),
    callTool("read_fit_file", { ref: "zepp-x:att-1" }),
    say("Li."),
  );
  const result = provider.requests.at(-1)?.messages.filter((line) => line.startsWith("toolResult:")).at(-1) ?? "";
  return (JSON.parse(result.slice("toolResult: ".length)) as { workout: Record<string, unknown> }).workout;
}

describe("o que read_fit_file traduz do arquivo", () => {
  test("sem distância é treino livre, que nunca afirma distância, passos ou trajeto", async () => {
    const free = await readOnly(await zeppWalk({ sport: "generic", meters: 0, cycles: undefined, laps: [], records: [] }));

    expect(free).toMatchObject({ type: "free_training", durationSeconds: 1500, calories: 150, hrZoneSeconds: [30, 120, 600, 500, 200, 50] });
    for (const key of ["distanceMeters", "avgSpeedKmh", "steps", "route", "splits", "activity"]) expect(free).not.toHaveProperty(key);
  });

  test("uma caminhada com distância zero também é treino livre", async () => {
    expect(await readOnly(await zeppWalk({ meters: 0 }))).toMatchObject({ type: "free_training" });
  });

  test("esteira (sub-esporte treadmill) é esteira, com a distância do arquivo e sem trajeto", async () => {
    const treadmill = await readOnly(await zeppWalk({ sport: "running", subSport: "treadmill", meters: 3000, cycles: 4000, cadence: 80, timerSeconds: 1500 }));

    expect(treadmill).toMatchObject({ type: "treadmill", distanceMeters: 3000, avgSpeedKmh: 7.2 });
    expect(treadmill).not.toHaveProperty("route");
    expect(treadmill).not.toHaveProperty("activity");
  });

  test("corrida: o arquivo que conta passadas (total_cycles 2000, cadência 80 por perna) vira 4000 passos e 160 por minuto", async () => {
    const run = await readOnly(await zeppWalk({ sport: "running", meters: 5000, cycles: 2000, cadence: 80, timerSeconds: 1500, laps: [{ seconds: 750, meters: 2500, cadence: 80 }] }));

    expect(run).toMatchObject({ type: "walking_running", activity: "running", steps: 4000, cadenceSpm: 160 });
    expect(run.splits).toEqual([{ distanceMeters: 2500, durationSeconds: 750, cadenceSpm: 160 }]);
  });

  test("a velocidade é a da sessão, não a média dos registros", async () => {
    // Os registros andam a 1,2 m/s em média (4,32 km/h); a sessão fez 2400 m em 1500 s (5,76 km/h).
    const walk = await readOnly(await zeppWalk());

    expect(walk.avgSpeedKmh).toBe(5.76);
  });

  test("as zonas que vêm numa mensagem time_in_zone da sessão também valem, sempre com seis posições", async () => {
    const walk = await readOnly(await zeppWalk({ zones: [10, 20, 30, 40], zonesInOwnMessage: true }));

    expect(walk.hrZoneSeconds).toEqual([10, 20, 30, 40, 0, 0]);
  });

  test("o fuso vem da diferença entre a hora do nome do arquivo e o início em UTC", async () => {
    const lisbon = await readOnly({ ...await zeppWalk(), filename: "Zepp20261201111500.fit" });

    expect(lisbon.startedAt).toBe("2026-12-01T11:15:00+01:00");
  });

  test("sem hora no nome do arquivo vale o fuso de São Paulo", async () => {
    const unnamed = await readOnly({ ...await zeppWalk(), filename: "sessao.fit" });

    expect(unnamed.startedAt).toBe("2026-12-01T07:15:00-03:00");
    expect(unnamed.sourceFile).toBe("sessao.fit");
  });
});

describe("o que read_fit_file recusa", () => {
  test("mais de uma sessão no arquivo: erro com o motivo, nada é gravado e o modelo não recebe treino para salvar", async () => {
    zeppEmail("zepp-1", {
      filename: "Zepp20261201071500.fit",
      bytes: await buildFit({ start: WALK_START, timerSeconds: 600, meters: 800 }, { start: new Date(WALK_START.getTime() + 3600_000), timerSeconds: 600, meters: 800 }),
    });

    const run = await runImport(...importFlow("zepp-1").slice(0, 3), say("Esse arquivo tem duas sessões."));

    expect(run).toMatchObject({ status: "completed" });
    expect(seen()).toContain("2 sessões");
    expect(await workouts()).toHaveLength(0);
  });

  test("mais voltas do que o save_workout aceita: recusa o arquivo inteiro, sem cortar voltas", async () => {
    const laps = Array.from({ length: 1001 }, () => ({ seconds: 1, meters: 2 }));
    zeppEmail("zepp-1", { filename: "Zepp20261201071500.fit", bytes: await buildFit({ start: WALK_START, timerSeconds: 1001, meters: 2002, laps }) });

    await runImport(...importFlow("zepp-1").slice(0, 3), say("Voltas demais."));

    expect(seen()).toContain("1001 voltas");
    expect(await workouts()).toHaveLength(0);
  });

  test("um arquivo corrompido ou que não é FIT volta como erro", async () => {
    zeppEmail("zepp-1", { filename: "Zepp20261201071500.fit", bytes: new TextEncoder().encode("isto nao e um arquivo fit, e so texto") });

    await runImport(...importFlow("zepp-1").slice(0, 3), say("Arquivo inválido."));

    expect(seen()).toContain("não é um arquivo FIT");
    expect(await workouts()).toHaveLength(0);
  });
});

describe("as ferramentas", () => {
  test("uma retomada sem o anexo em memória baixa de novo pela referência", async () => {
    zeppEmail("zepp-1", await zeppWalk());

    await runImport(callTool("read_fit_file", { ref: "zepp-1:att-1" }), say("Li."));

    expect(mailbox.downloads).toEqual(["zepp-1:att-1"]);
    expect(seen()).toContain('"sourceFile":"Zepp20261201071500.fit"');
  });

  test("o binário nunca chega ao modelo", async () => {
    const { filename, bytes } = await zeppWalk();
    zeppEmail("zepp-1", { filename, bytes });

    await runImport(...importFlow("zepp-1"));

    expect(seen()).not.toContain(Buffer.from(bytes).toString("base64"));
    expect(seen()).not.toContain(Buffer.from(bytes).toString("latin1").slice(0, 40));
  });

  test("o perfil email lê o .fit e grava o treino, mas não grava a noite de sono (ela não vem pelo e-mail)", async () => {
    await runImport(say("Nada a fazer."));

    expect(provider.requests[0]?.tools).toEqual(expect.arrayContaining(["read_fit_file", "save_workout", "download_attachment"]));
    expect(provider.requests[0]?.tools).not.toContain("save_sleep_night");
  });

  test("o agente geral do dono também importa treinos pelo chat, e o de outra pessoa não vê o e-mail nem o .fit", async () => {
    api.ai.route = "none";
    provider.script(say("Ok."));
    const started = await api.call("POST", "/api/requests", OWNER, { userId: OWNER, text: "importe meus treinos da semana" });
    expect(started.status, JSON.stringify(started.json)).toBeLessThan(300);
    await api.drain();
    expect(provider.requests[0]?.tools).toEqual(expect.arrayContaining(["read_fit_file", "save_workout", "save_sleep_night"]));

    const other = newUser();
    provider.script(say("Ok."));
    await api.call("POST", "/api/requests", other, { userId: other, text: "importe meus treinos da semana" });
    await api.drain();
    expect(provider.requests[0]?.tools).toEqual(expect.arrayContaining(["save_workout"]));
    expect(provider.requests[0]?.tools).not.toContain("read_fit_file");
    expect(provider.requests[0]?.tools).not.toContain("download_attachment");
  });
});

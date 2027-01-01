import { describe, expect, it } from "vitest";
import { MACHINE_OFFLINE_AFTER_SECONDS, MACHINE_PROGRAMS, MACHINE_REQUEST_VALID_SECONDS, MAX_MACHINE_MODELS, machineOnline, requestValid } from "./machines";
import {
  LOCAL_PROGRAMS, machineDtoSchema, machineModelRequestSchema, machineModelSpecSchema, machineReportResultSchema, machineReportSchema, machinesSchema,
} from "./schemas";

const ID = "0b7f3a52-6c1e-4d8a-9a43-2f1d5c8e7b90";
const report = {
  name: "mesa-linux",
  os: "linux",
  appVersion: "0.4.2",
  programs: [
    { program: "claude", state: "ready", version: "2.1.88" },
    { program: "opencode", state: "signed_out", version: "2.6.3" },
    { program: "codex", state: "missing", version: null },
  ],
  models: [] as unknown[],
  handledRequestId: 0,
};
const model = {
  id: "bonsai-2-9b",
  name: "Bonsai 2 9B",
  company: "PrismML",
  companyId: "prismml",
  bytes: 2_600_000_000,
  fit: "good",
  state: "available",
  downloadedBytes: null,
  failure: null,
};

/** O que o computador recebe para baixar: so partes conferidas, nunca o endereco. */
const spec = {
  id: "bonsai-2-9b",
  name: "Bonsai 2 9B",
  company: "PrismML",
  companyId: "prismml",
  bytes: 2_600_000_000,
  sha256: "a".repeat(64),
  source: { kind: "huggingface", repository: "prism/bonsai", revision: "b".repeat(40), file: "bonsai-q4.gguf" },
};
const ollamaSpec = { ...spec, id: "ollama~qwen3~8b", source: { kind: "ollama", name: "qwen3", tag: "8b" } };

describe("o relato da maquina", () => {
  it("aceita maquina, versao do app e, por programa, a situacao e a versao", () => {
    expect(machineReportSchema.parse(report)).toEqual(report);
  });

  it("so conhece os programas com que o app sabe conversar, e cada um uma vez", () => {
    expect(MACHINE_PROGRAMS.every((program) => (LOCAL_PROGRAMS as readonly string[]).includes(program))).toBe(true);
    expect(machineReportSchema.safeParse({ ...report, programs: [{ program: "gemini", state: "ready", version: "1.0.0" }] }).success).toBe(false);
    const twice = [report.programs[0], report.programs[0]];
    expect(machineReportSchema.safeParse({ ...report, programs: twice }).success).toBe(false);
  });

  it("nao deixa um programa ausente ter versao nem um instalado ficar sem situacao", () => {
    expect(machineReportSchema.safeParse({ ...report, programs: [{ program: "codex", state: "missing", version: "1.0.0" }] }).success).toBe(false);
    expect(machineReportSchema.safeParse({ ...report, programs: [{ program: "codex", state: "installed", version: "1.0.0" }] }).success).toBe(false);
  });

  it("recusa campo a mais, em qualquer nivel: credencial, e-mail, plano, caminho e usuario nao tem onde entrar", () => {
    for (const extra of ["token", "email", "plan", "path", "user", "account", "login", "apiKey"]) {
      expect(machineReportSchema.safeParse({ ...report, [extra]: "x" }).success).toBe(false);
      const program = { program: "claude", state: "ready", version: "2.1.88", [extra]: "x" };
      expect(machineReportSchema.safeParse({ ...report, programs: [program] }).success).toBe(false);
    }
  });

  it("a versao e so o numero: caminho, texto solto e quebra de linha ficam de fora", () => {
    const withVersion = (version: string) => machineReportSchema.safeParse({ ...report, programs: [{ program: "claude", state: "ready", version }] }).success;
    expect(withVersion("2.1.88")).toBe(true);
    expect(withVersion("2.1.88 (Claude Code)")).toBe(false);
    expect(withVersion("/home/ana/.local/bin/claude")).toBe(false);
    expect(withVersion("2.1.88\n")).toBe(false);
    expect(withVersion("1".repeat(33))).toBe(false);
    expect(machineReportSchema.safeParse({ ...report, appVersion: "C:\\Users\\ana" }).success).toBe(false);
  });

  it("o nome da maquina nao carrega caminho nem e-mail e cabe no limite", () => {
    const named = (name: string) => machineReportSchema.safeParse({ ...report, name }).success;
    expect(named("mesa-linux")).toBe(true);
    expect(named("MacBook da Ana (casa)")).toBe(true);
    expect(named("/home/ana")).toBe(false);
    expect(named("C:\\Users\\ana")).toBe(false);
    expect(named("ana@exemplo.com")).toBe(false);
    expect(named("")).toBe(false);
    expect(named("   ")).toBe(false);
    expect(named("a\nb")).toBe(false);
    expect(named("a".repeat(41))).toBe(false);
  });

  it("o sistema e de uma lista fechada", () => {
    expect(machineReportSchema.safeParse({ ...report, os: "linux" }).success).toBe(true);
    expect(machineReportSchema.safeParse({ ...report, os: "Linux 6.8 x86_64" }).success).toBe(false);
  });
});

describe("a maquina na leitura", () => {
  const { handledRequestId: _handled, ...shown } = report;
  const machine = { id: ID, ...shown, online: true, lastSeenAt: "2026-12-24T12:00:00.000Z" };

  it("e estrita: o que a API devolve e o que o relato trouxe, mais ligada e visto em", () => {
    expect(machineDtoSchema.parse(machine)).toEqual(machine);
    expect(machineDtoSchema.safeParse({ ...machine, extra: 1 }).success).toBe(false);
    const catalog = [{ id: "bonsai-2-4b", name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", description: "O mais leve da lista.", bytes: 1212103520, ramGb: 8 }];
    expect(machinesSchema.parse({ machines: [machine], catalog })).toEqual({ machines: [machine], catalog });
    expect(machinesSchema.parse({ machines: [], catalog })).toEqual({ machines: [], catalog });
    expect(machinesSchema.safeParse({ machines: [machine] }).success).toBe(false);
    expect(machinesSchema.safeParse({ machines: [machine], catalog, extra: 1 }).success).toBe(false);
    expect(machinesSchema.safeParse({ machines: [], catalog: [...catalog, ...catalog] }).success).toBe(false);
    for (const field of ["description", "ramGb"]) {
      const { [field]: _missing, ...without } = catalog[0] as Record<string, unknown>;
      expect(machinesSchema.safeParse({ machines: [], catalog: [without] }).success).toBe(false);
    }
  });
});

describe("os modelos do relato", () => {
  const withModels = (models: unknown[], more: Record<string, unknown> = {}) => machineReportSchema.safeParse({ ...report, models, ...more });
  const withModel = (patch: Record<string, unknown>) => withModels([{ ...model, ...patch }]).success;

  it("o relato leva os modelos, sempre, e uma lista vazia vale", () => {
    expect(withModels([]).success).toBe(true);
    expect(withModels([model]).success).toBe(true);
    const { models: _models, ...without } = report;
    expect(machineReportSchema.safeParse(without).success).toBe(false);
    const { handledRequestId: _handled, ...unread } = report;
    expect(machineReportSchema.safeParse(unread).success).toBe(false);
  });

  it("cada modelo e fechado: nem caminho, nem endereco, nem campo a mais", () => {
    for (const extra of ["path", "url", "sha256", "file", "revision", "user"]) expect(withModel({ [extra]: "x" })).toBe(false);
    expect(withModel({ name: "/home/ana/modelo.gguf" })).toBe(false);
    expect(withModel({ name: "https://exemplo.com/modelo" })).toBe(false);
    expect(withModel({ company: "ana@exemplo.com" })).toBe(false);
    expect(withModel({ name: "a".repeat(41) })).toBe(false);
    expect(withModel({ id: "../modelo" })).toBe(false);
    expect(withModel({ id: "Bonsai 2" })).toBe(false);
    expect(withModel({ companyId: "C:\\Users" })).toBe(false);
  });

  it("os nomes que o catalogo traz passam", () => {
    for (const name of ["Bonsai 2 9B", "Gemma 4 E4B", "Qwen3.5-9B", "gpt-oss-20b"]) expect(withModel({ name })).toBe(true);
  });

  it("tamanho, se cabe e estado sao de listas e limites fechados", () => {
    expect(withModel({ bytes: 0 })).toBe(false);
    expect(withModel({ bytes: -1 })).toBe(false);
    expect(withModel({ bytes: 1.5 })).toBe(false);
    expect(withModel({ bytes: 2 ** 41 })).toBe(false);
    expect(withModel({ fit: "maybe" })).toBe(false);
    expect(withModel({ fit: "slow" })).toBe(true);
    expect(withModel({ fit: "no" })).toBe(true);
    expect(withModel({ state: "paused" })).toBe(false);
  });

  it("os bytes baixados so existem enquanto baixa, e nunca passam do tamanho", () => {
    expect(withModel({ state: "downloading", downloadedBytes: 1_000 })).toBe(true);
    expect(withModel({ state: "downloading", downloadedBytes: 0 })).toBe(true);
    expect(withModel({ state: "downloading", downloadedBytes: model.bytes })).toBe(true);
    expect(withModel({ state: "downloading", downloadedBytes: model.bytes + 1 })).toBe(false);
    expect(withModel({ state: "downloading", downloadedBytes: null })).toBe(false);
    expect(withModel({ state: "ready", downloadedBytes: 1_000 })).toBe(false);
    expect(withModel({ state: "available", downloadedBytes: 1_000 })).toBe(false);
  });

  it("a falha do ultimo pedido e de uma lista fechada e so cabe num modelo que nao esta baixando nem pronto", () => {
    for (const failure of ["no_space", "needs_program", "does_not_fit", "failed"]) expect(withModel({ failure })).toBe(true);
    expect(withModel({ failure: "disk exploded" })).toBe(false);
    expect(withModel({ state: "ready", failure: "no_space" })).toBe(false);
    // So apagar falha num modelo baixado: ele esta respondendo.
    expect(withModel({ state: "ready", failure: "in_use" })).toBe(true);
    expect(withModel({ failure: "in_use" })).toBe(false);
    expect(withModel({ state: "downloading", downloadedBytes: 1, failure: "failed" })).toBe(false);
  });

  it("a lista e limitada e cada modelo aparece uma vez", () => {
    expect(withModels([model, model]).success).toBe(false);
    const many = Array.from({ length: MAX_MACHINE_MODELS + 1 }, (_, index) => ({ ...model, id: `modelo-${index}` }));
    expect(withModels(many.slice(0, MAX_MACHINE_MODELS)).success).toBe(true);
    expect(withModels(many).success).toBe(false);
  });

  it("o pedido ja tratado e um numero inteiro, a partir de zero", () => {
    for (const handledRequestId of [0, 1, 4096]) expect(withModels([], { handledRequestId }).success).toBe(true);
    for (const handledRequestId of [-1, 1.5, "3", null]) expect(withModels([], { handledRequestId }).success).toBe(false);
  });
});

describe("os modelos na leitura e o pedido de longe", () => {
  const { handledRequestId: _handled, ...shown } = report;
  const machine = { id: ID, ...shown, online: true, lastSeenAt: "2026-12-24T12:00:00.000Z" };
  const read = { ...model, description: "Conversa e tarefas gerais.", ramGb: 8, request: null };

  it("a leitura devolve cada modelo com o pedido que espera o computador, ou nenhum", () => {
    const asked = { ...read, request: { id: 3, action: "download", requestedAt: "2026-12-24T12:00:00.000Z" } };
    expect(machineDtoSchema.parse({ ...machine, models: [read, { ...asked, id: "outro" }] }).models).toHaveLength(2);
    expect(machineDtoSchema.safeParse({ ...machine, models: [{ ...model }] }).success).toBe(false);
    expect(machineDtoSchema.safeParse({ ...machine, models: [{ ...asked, request: { ...asked.request, action: "delete" } }] }).success).toBe(true);
    expect(machineDtoSchema.safeParse({ ...machine, models: [{ ...asked, request: { ...asked.request, action: "install" } }] }).success).toBe(false);
    expect(machineDtoSchema.safeParse({ ...machine, models: [{ ...asked, request: { ...asked.request, extra: 1 } }] }).success).toBe(false);
  });

  it("um modelo pedido no Ollama, que o computador ainda nao mediu, nao tem descricao nem diz se cabe", () => {
    const asked = { ...read, id: "ollama~qwen3~8b", name: "qwen3 8b", description: null, fit: null };
    expect(machineDtoSchema.safeParse({ ...machine, models: [asked] }).success).toBe(true);
    expect(machineReportSchema.safeParse({ ...report, models: [{ ...model, fit: null }] }).success).toBe(false);
  });

  it("a resposta do relato leva os pedidos a cumprir: id, modelo, acao e o que baixar", () => {
    const requests = [
      { id: 3, modelId: "bonsai-2-9b", action: "download", model: spec },
      { id: 4, modelId: "gemma-4-e4b", action: "stop", model: null },
      { id: 5, modelId: "gemma-4-e4b", action: "delete", model: null },
      // So o computador conhece este: foi ele que o relatou.
      { id: 6, modelId: "so-do-app", action: "download", model: null },
    ];
    expect(machineReportResultSchema.parse({ machine, requests })).toEqual({ machine, requests });
    expect(machineReportResultSchema.safeParse({ machine }).success).toBe(false);
    expect(machineReportResultSchema.safeParse({ machine, requests: [{ ...requests[0], path: "/x" }] }).success).toBe(false);
    expect(machineReportResultSchema.safeParse({ machine, requests: [{ ...requests[0], id: 0 }] }).success).toBe(false);
    for (const action of ["stop", "delete"]) expect(machineReportResultSchema.safeParse({ machine, requests: [{ ...requests[0], action }] }).success).toBe(false);
    expect(machineReportResultSchema.safeParse({ machine, requests: [{ ...requests[0], action: "install" }] }).success).toBe(false);
  });

  it("o que baixar vem em partes conferidas: nem endereco, nem caminho, nem campo a mais", () => {
    const accepts = (value: unknown) => machineModelSpecSchema.safeParse(value).success;
    const fromFile = (patch: Record<string, unknown>) => accepts({ ...spec, source: { ...spec.source, ...patch } });
    const fromOllama = (patch: Record<string, unknown>) => accepts({ ...ollamaSpec, source: { ...ollamaSpec.source, ...patch } });

    expect(accepts(spec)).toBe(true);
    expect(accepts(ollamaSpec)).toBe(true);
    expect(fromOllama({ name: "ana/qwen-pt" })).toBe(true);
    for (const file of ["../fora.gguf", "pasta/modelo.gguf", ".oculto.gguf", "modelo.sh", "modelo.gguf\n"]) expect(fromFile({ file })).toBe(false);
    for (const repository of ["prism", "https://exemplo.com/a", "../a", "a/b/c"]) expect(fromFile({ repository })).toBe(false);
    expect(fromFile({ revision: "main" })).toBe(false);
    for (const name of ["../qwen3", "a/b/c", "qwen3?x=1", "https://exemplo.com", ""]) expect(fromOllama({ name })).toBe(false);
    for (const tag of ["../8b", "8b/x", "8b\n", ""]) expect(fromOllama({ tag })).toBe(false);
    expect(accepts({ ...spec, sha256: "a".repeat(63) })).toBe(false);
    expect(accepts({ ...spec, sha256: "A".repeat(64) })).toBe(false);
    expect(accepts({ ...spec, bytes: 0 })).toBe(false);
    expect(accepts({ ...spec, url: "https://exemplo.com/a.gguf" })).toBe(false);
    expect(fromFile({ url: "https://exemplo.com/a.gguf" })).toBe(false);
    expect(accepts({ ...spec, source: { kind: "http", url: "https://exemplo.com/a.gguf" } })).toBe(false);
  });

  it("o pedido da pessoa leva so a acao: baixar, parar ou apagar", () => {
    for (const action of ["download", "stop", "delete"]) expect(machineModelRequestSchema.parse({ action })).toEqual({ action });
    expect(machineModelRequestSchema.safeParse({ action: "install" }).success).toBe(false);
    expect(machineModelRequestSchema.safeParse({ action: "download", url: "https://exemplo.com/a.gguf" }).success).toBe(false);
    expect(machineModelRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe("ligado ou desligado", () => {
  const now = new Date("2026-12-24T12:00:00.000Z");
  const seen = (secondsAgo: number) => new Date(now.getTime() - secondsAgo * 1000).toISOString();

  it("e um tempo so, contado do ultimo sinal", () => {
    expect(machineOnline(seen(0), now)).toBe(true);
    expect(machineOnline(seen(MACHINE_OFFLINE_AFTER_SECONDS), now)).toBe(true);
    expect(machineOnline(seen(MACHINE_OFFLINE_AFTER_SECONDS + 1), now)).toBe(false);
  });

  it("deixa passar tres batidas do app antes de dizer que desligou", () => {
    expect(MACHINE_OFFLINE_AFTER_SECONDS).toBeGreaterThanOrEqual(3 * 60);
  });
});

describe("quanto vale um pedido de longe", () => {
  const now = new Date("2026-12-24T12:00:00.000Z");
  const asked = (secondsAgo: number) => new Date(now.getTime() - secondsAgo * 1000).toISOString();

  it("vale ate o prazo, contado do pedido, e depois deixa de valer", () => {
    expect(requestValid(asked(0), now)).toBe(true);
    expect(requestValid(asked(MACHINE_REQUEST_VALID_SECONDS), now)).toBe(true);
    expect(requestValid(asked(MACHINE_REQUEST_VALID_SECONDS + 1), now)).toBe(false);
  });

  it("e de horas, nao de dias: um computador que liga na semana seguinte nao baixa o que ninguem mais quer", () => {
    expect(MACHINE_REQUEST_VALID_SECONDS).toBeLessThanOrEqual(24 * 60 * 60);
    expect(MACHINE_REQUEST_VALID_SECONDS).toBeGreaterThanOrEqual(60 * 60);
  });
});

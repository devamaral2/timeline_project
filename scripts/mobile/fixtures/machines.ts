/**
 * Fixtures dos computadores da pessoa (spec #501, ticket #526): as respostas de `GET /api/ai/machines` e o relato do app
 * (validados pelos schemas do contrato), os textos e as regras do web (`lib/machines`), para o Android (#527) dizer o mesmo
 * em cada estado: nenhum computador, ligado, desligado, sem conta e não instalado. O "agora" é fixo para o "visto há".
 */
import "../css-stub";
import { claudeOnHost, localWays, machineRow, SERVICE_PROGRAM, seenText, servicesWithLocalProgram, wayText } from "../../../apps/web/src/lib/machines/machines";
import { COMPUTER_MODEL_TEXTS } from "../../../apps/web/src/lib/machines/model-texts";
import {
  computerBadges, computerConnected, computerFavoriteId, computerGroups, computerNote, computerPickerGroup, favoriteComputerRows, formatGb, searchComputerRows, listedGroups, modelsSearchWords, narrowToQuery, searchCount,
} from "../../../apps/web/src/lib/machines/models";
import { MACHINE_TEXTS } from "../../../apps/web/src/lib/machines/texts";
import type { MachineDto, MachineModelDto } from "../../../packages/contracts/src/machines";
import { MACHINE_ERROR_MESSAGES, MACHINE_OFFLINE_AFTER_SECONDS, MACHINE_PROGRAMS, MAX_MACHINES } from "../../../packages/contracts/src/machines";
import {
  machineDtoSchema, machineModelRequestSchema, machineReportResultSchema, machineReportSchema, machineRequestResultSchema, machinesSchema,
  modelOptionsSchema,
} from "../../../packages/contracts/src/schemas";

const NOW = "2026-12-24T12:00:00.000Z";
/** O catálogo do app que a API entrega com a lista (ADR 0093): fixo aqui, para o Android não depender de uma edição do catálogo. */
const CATALOG = [
  { id: "bonsai-2-9b", name: "Bonsai 2 9B", company: "PrismML", companyId: "prism-ml", bytes: 2_556_640_128 },
  { id: "bonsai-2-4b", name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", bytes: 1_212_103_520 },
];
const ago = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

const machine = (patch: Partial<MachineDto> & Pick<MachineDto, "id" | "name">): MachineDto =>
  machineDtoSchema.parse({ os: "linux", appVersion: "0.4.2", online: true, lastSeenAt: ago(0), programs: [], models: [], ...patch });

/** A lista de modelos com e sem a conexão `claude_code`: só ela diz que o Claude Code deste computador está ligado (ADR 0037). */
const hostOptions = (...connections: string[]) =>
  modelOptionsSchema.parse({
    default: { provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" },
    companies: [{
      id: "anthropic", name: "Anthropic",
      models: [{
        id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5",
        connections: connections.map((provider) => ({
          provider, name: provider, model: "claude-haiku-5-5", efforts: ["low", "medium"], fast: false, ultracode: false,
        })),
      }],
    }],
  });
const HOST_CASES = [
  ["só pela API", hostOptions("anthropic")],
  ["com o Claude Code do computador", hostOptions("anthropic", "claude_code")],
  ["sem nenhuma conexão", hostOptions()],
] as const;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const READY = machine({ id: ID(1), name: "mesa-linux", programs: [{ program: "claude", state: "ready", version: "2.1.88" }] });
const MIXED = machine({
  id: ID(2),
  name: "notebook",
  programs: [
    { program: "claude", state: "signed_out", version: "2.1.88" },
    { program: "opencode", state: "ready", version: "2.6.3" },
    { program: "codex", state: "missing", version: null },
  ],
});
const OFF = machine({ id: ID(3), name: "antigo", online: false, lastSeenAt: ago(130), programs: [{ program: "claude", state: "ready", version: "2.1.88" }] });

const gb = (size: number) => Math.round(size * 1e9);
const model = (patch: Partial<MachineModelDto> & Pick<MachineModelDto, "id" | "name">): MachineModelDto => ({
  company: "Google", companyId: "google", bytes: gb(2.6), fit: "good", state: "available", downloadedBytes: null, failure: null, request: null, ...patch,
});
const REQUESTED_AT = ago(5);
/** Cada estado de um modelo que a página mostra, num computador ligado. */
const MODELS: MachineModelDto[] = [
  model({ id: "pronto", name: "Gemma 4 E2B", state: "ready" }),
  model({ id: "baixando", name: "Gemma 4 E4B", bytes: gb(5.2), state: "downloading", downloadedBytes: gb(2.6) }),
  model({ id: "para-baixar", name: "Qwen 3 4B", company: "Alibaba", companyId: "alibaba", bytes: gb(2.5), fit: "slow" }),
  model({ id: "nao-cabe", name: "Llama 4 Scout", company: "Meta", companyId: "meta", bytes: gb(60), fit: "no" }),
  model({ id: "sem-espaco", name: "Phi 5 Mini", company: "Microsoft", companyId: "microsoft", bytes: gb(2.2), failure: "no_space" }),
  model({ id: "pedido-baixar", name: "Mistral Small", company: "Mistral", companyId: "mistral", bytes: gb(4.1), request: { id: 7, action: "download", requestedAt: REQUESTED_AT } }),
  model({
    id: "pedido-parar", name: "Gemma 4 E12B", bytes: gb(7.4), state: "downloading", downloadedBytes: gb(1.1),
    request: { id: 8, action: "stop", requestedAt: REQUESTED_AT },
  }),
  model({ id: "pedido-cancelado", name: "Phi 5 Mini", company: "Microsoft", companyId: "microsoft", bytes: gb(2.2), request: { id: 9, action: "stop", requestedAt: REQUESTED_AT } }),
];
const WITH_MODELS = machine({ id: ID(4), name: "estação", programs: [{ program: "opencode", state: "ready", version: "2.6.3" }], models: MODELS });
/** O computador antes de qualquer pedido, e como ele fica com o pedido de baixar o "Qwen 3 4B" ou o de parar o "Gemma 4 E4B". */
const NO_REQUESTS = machine({ ...WITH_MODELS, models: MODELS.map((entry) => ({ ...entry, request: null })) });
const asked = (id: string, request: NonNullable<MachineModelDto["request"]>) =>
  machine({ ...NO_REQUESTS, models: NO_REQUESTS.models.map((entry) => (entry.id === id ? { ...entry, request } : entry)) });
const WITH_MODELS_OFF = machine({
  id: ID(5), name: "notebook-velho", online: false, lastSeenAt: ago(130),
  models: [model({ id: "pronto", name: "Gemma 4 E2B", state: "ready" }), model({ id: "para-baixar", name: "Qwen 3 4B", company: "Alibaba", companyId: "alibaba", bytes: gb(2.5) })],
});
const WITH_EMPTY_LIST = machine({ id: ID(6), name: "recem-ligado" });

/** Os estados da linha "Modelos no computador" e do grupo do seletor, cada um com os computadores que o produzem. */
const MODEL_CASES: [string, MachineDto[]][] = [
  ["none", []],
  ["no-models-reported", [WITH_EMPTY_LIST]],
  ["all-states", [WITH_MODELS]],
  ["offline-with-ready", [WITH_MODELS_OFF]],
  ["several", [WITH_MODELS_OFF, WITH_MODELS, READY]],
];
const QUERIES = ["", "gemma", "gemma 4 e2", "qwen", "llama", "nada"];

/** Os estados da página, cada um com os computadores que o produzem. */
const CASES: [string, MachineDto[]][] = [
  ["none", []],
  ["online-ready", [READY]],
  ["offline", [OFF]],
  ["signed-out-and-missing", [MIXED]],
  ["several", [OFF, MIXED, READY]],
];

const SEEN_MINUTES = [0, 1, 4, 59, 60, 61, 60 * 23 + 59, 60 * 24, 60 * 24 * 3];

export function machinesFixtures(): Record<string, unknown> {
  const now = new Date(NOW);
  return {
    "machines-texts": {
      programWay: MACHINE_TEXTS.programWay,
      program: MACHINE_TEXTS.program,
      loginCommand: MACHINE_TEXTS.loginCommand,
      ready: MACHINE_TEXTS.ready,
      copy: MACHINE_TEXTS.copy,
      copied: MACHINE_TEXTS.copied,
      title: MACHINE_TEXTS.title,
      loading: MACHINE_TEXTS.loading,
      failed: MACHINE_TEXTS.failed,
      retry: MACHINE_TEXTS.retry,
      empty: MACHINE_TEXTS.empty,
      online: MACHINE_TEXTS.online,
      os: MACHINE_TEXTS.os,
      programState: MACHINE_TEXTS.programState,
      remove: MACHINE_TEXTS.remove,
      wayHost: MACHINE_TEXTS.wayHost,
      removeNote: MACHINE_TEXTS.removeNote,
      confirmRemove: MACHINE_TEXTS.confirmRemove,
      removing: MACHINE_TEXTS.removing,
      removeFailed: MACHINE_TEXTS.removeFailed,
      seenNow: MACHINE_TEXTS.seenNow,
      /** O que cada função de texto diz com um nome e um número de exemplo. */
      samples: {
        wayReady: MACHINE_TEXTS.wayReady("mesa-linux"),
        waySignedOut: MACHINE_TEXTS.waySignedOut("notebook"),
        wayMissing: MACHINE_TEXTS.wayMissing("notebook"),
        wayOff: MACHINE_TEXTS.wayOff("antigo", "visto há 2 h"),
        offline: MACHINE_TEXTS.offline("visto há 2 h"),
        appVersion: MACHINE_TEXTS.appVersion("0.4.2"),
        programLine: MACHINE_TEXTS.programLine("Claude", "pronto"),
        copyLabel: MACHINE_TEXTS.copyLabel("codex login"),
        removeLabel: MACHINE_TEXTS.removeLabel("mesa-linux"),
        removeQuestion: MACHINE_TEXTS.removeQuestion("mesa-linux"),
        removed: MACHINE_TEXTS.removed("mesa-linux"),
      },
    },
    "machines-limits": {
      programs: MACHINE_PROGRAMS,
      maxMachines: MAX_MACHINES,
      offlineAfterSeconds: MACHINE_OFFLINE_AFTER_SECONDS,
      serviceProgram: SERVICE_PROGRAM,
    },
    /** `GET /api/ai/machines` e o corpo do relato do app. */
    "machines-list": machinesSchema.parse({ machines: [OFF, MIXED, READY], catalog: CATALOG }),
    "machines-list-empty": machinesSchema.parse({ machines: [], catalog: CATALOG }),
    "machines-report": machineReportSchema.parse({
      name: "mesa-linux",
      os: "linux",
      appVersion: "0.4.2",
      programs: [{ program: "claude", state: "ready", version: "2.1.88" }, { program: "codex", state: "missing", version: null }],
      models: [],
      handledRequestId: 0,
    }),
    /** O relato do app com modelos e a resposta do `PUT`: os pedidos que ele ainda tem de cumprir. */
    "machines-models-report": machineReportSchema.parse({
      name: "estacao", os: "linux", appVersion: "0.5.0", programs: [{ program: "opencode", state: "ready", version: "2.6.3" }],
      models: [
        { id: "gemma-4-e2b", name: "Gemma 4 E2B", company: "Google", companyId: "google", bytes: gb(2.6), fit: "good", state: "ready", downloadedBytes: null, failure: null },
        { id: "gemma-4-e4b", name: "Gemma 4 E4B", company: "Google", companyId: "google", bytes: gb(5.2), fit: "good", state: "downloading", downloadedBytes: gb(2.6), failure: null },
        { id: "llama-4-scout", name: "Llama 4 Scout", company: "Meta", companyId: "meta", bytes: gb(60), fit: "no", state: "available", downloadedBytes: null, failure: "does_not_fit" },
      ],
      handledRequestId: 6,
    }),
    "machines-models-report-result": machineReportResultSchema.parse({
      machine: { ...WITH_MODELS, id: ID(4) },
      requests: [{ id: 7, modelId: "pedido-baixar", action: "download" }, { id: 8, modelId: "pedido-parar", action: "stop" }, { id: 9, modelId: "pedido-cancelado", action: "stop" }],
    }),
    /** Pedir baixar ou parar de longe (`PUT .../models/:modelId/request`): o corpo e a resposta. */
    "machines-models-request": {
      download: machineModelRequestSchema.parse({ action: "download" }),
      stop: machineModelRequestSchema.parse({ action: "stop" }),
      result: machineRequestResultSchema.parse({ machine: WITH_MODELS }),
    },
    /** As recusas do pedido, como a API as escreve (`{ error, code }`): 404 para o modelo que o computador não tem, 409 para o que não cabe. */
    "machines-models-errors": {
      notOnMachine: { error: MACHINE_ERROR_MESSAGES.model_not_on_machine, code: "model_not_on_machine" },
      doesNotFit: { error: MACHINE_ERROR_MESSAGES.model_does_not_fit, code: "model_does_not_fit" },
    },
    /** O pedido de longe pela rede: a lista de antes e a resposta de cada pedido (`PUT .../models/:modelId/request`). */
    "machines-models-asked": {
      before: machinesSchema.parse({ machines: [NO_REQUESTS], catalog: CATALOG }),
      download: machineRequestResultSchema.parse({ machine: asked("para-baixar", { id: 10, action: "download", requestedAt: NOW }) }),
      stop: machineRequestResultSchema.parse({ machine: asked("baixando", { id: 11, action: "stop", requestedAt: NOW }) }),
    },
    "machines-models-list": machinesSchema.parse({ machines: [WITH_MODELS_OFF, WITH_MODELS, READY], catalog: CATALOG }),
    "machines-models-texts": {
      ...Object.fromEntries(
        Object.entries(COMPUTER_MODEL_TEXTS).filter(([, value]) => typeof value !== "function"),
      ),
      samples: {
        badgeReadyOne: COMPUTER_MODEL_TEXTS.badgeReady(1, "Gemma 4 E2B"),
        badgeReadyMany: COMPUTER_MODEL_TEXTS.badgeReady(2, "Gemma 4 E2B"),
        badgeDownloadingOne: COMPUTER_MODEL_TEXTS.badgeDownloading(42, 1),
        badgeDownloadingMany: COMPUTER_MODEL_TEXTS.badgeDownloading(42, 2),
        noteOne: COMPUTER_MODEL_TEXTS.noteOne("estação"),
        machineOff: COMPUTER_MODEL_TEXTS.machineOff("visto há 2 h"),
        machineHeading: COMPUTER_MODEL_TEXTS.machineHeading("estação", "ligado"),
        machineModels: COMPUTER_MODEL_TEXTS.machineModels("estação"),
        gb: COMPUTER_MODEL_TEXTS.gb("2,6"),
        statusAvailable: COMPUTER_MODEL_TEXTS.statusAvailable("2,6", "roda bem"),
        statusDownloading: COMPUTER_MODEL_TEXTS.statusDownloading("1,3", "2,6", 50),
        statusReady: COMPUTER_MODEL_TEXTS.statusReady("2,6"),
        downloadLabel: COMPUTER_MODEL_TEXTS.downloadLabel("Qwen 3 4B", "2,5", "estação"),
        stopLabel: COMPUTER_MODEL_TEXTS.stopLabel("Qwen 3 4B", "estação"),
        cancelLabel: COMPUTER_MODEL_TEXTS.cancelLabel("Qwen 3 4B", "estação"),
        requested: COMPUTER_MODEL_TEXTS.requested("Qwen 3 4B"),
        stopRequested: COMPUTER_MODEL_TEXTS.stopRequested("Qwen 3 4B"),
        pickerDetail: COMPUTER_MODEL_TEXTS.pickerDetail("2,6", "estação", true, null),
        pickerDetailToInstall: COMPUTER_MODEL_TEXTS.pickerDetail("2,6", null, false, COMPUTER_MODEL_TEXTS.pickerToInstall),
        pickerDownloading: COMPUTER_MODEL_TEXTS.pickerDownloading(42),
      },
    },
    /** Os modelos de cada caso como o web os mostra: grupos, selos, nota, busca e o grupo do seletor. */
    "machines-models-rules": {
      now: NOW,
      gb: [0, 950_000_000, gb(2.6), gb(60)].map((bytes) => ({ bytes, result: formatGb(bytes) })),
      cases: MODEL_CASES.map(([name, machines]) => {
        const groups = computerGroups(machines, now);
        return {
          name,
          machines,
          groups,
          badges: computerBadges(groups),
          connected: computerConnected(groups),
          note: computerNote(groups, machines.length),
          searchWords: modelsSearchWords(groups),
          queries: QUERIES.map((query) => ({
            query,
            groups: narrowToQuery(groups, query).map((group) => ({ machineId: group.machineId, models: group.models.map((entry) => entry.id) })),
            count: searchCount(groups, query),
          })),
        };
      }),
    },
    /** Sem computador com modelos, a linha lista o catálogo do app (`listedGroups`), com "Baixar" e sem cabeçalho. */
    "machines-models-catalog": {
      catalog: CATALOG,
      groups: listedGroups([], CATALOG),
      note: computerNote(listedGroups([], CATALOG), 0),
      noteWithMachine: computerNote(listedGroups([], CATALOG), 1),
    },
    "model-picker-local": {
      now: NOW,
      // `group` é o do modelo padrão e dos agentes (só se lê); `choosable` é o da conversa (ADR 0093): o de um computador ligado se escolhe.
      cases: MODEL_CASES.map(([name, machines]) => ({ name, machines, group: computerPickerGroup(machines, []), choosable: computerPickerGroup(machines, [], true) })),
      // Sem computador com modelos, a aba mostra o catálogo.
      catalog: { models: CATALOG, group: computerPickerGroup([], CATALOG, true) },
      search: ["", "gemma", "GOOGLE", "9b", "zzz"].map((query) => ({
        query, result: searchComputerRows(computerPickerGroup([], CATALOG, true)?.rows ?? [], query).map((row) => row.key),
      })),
      // Guardados nos favoritos: na ordem em que foram guardados, só o que está instalado.
      favorites: MODEL_CASES.map(([, machines]) => {
        const group = computerPickerGroup(machines, [], true);
        const saved = ["openai/gpt-6", ...(group?.rows ?? []).map((row) => computerFavoriteId(row)).reverse()];
        return { machines, favorites: saved, result: favoriteComputerRows(group, saved).map((row) => row.key) };
      }),
    },
    "machines-rules": {
      now: NOW,
      cases: CASES.map(([name, machines]) => ({
        name,
        machines,
        services: servicesWithLocalProgram(machines),
        ways: MACHINE_PROGRAMS.map((program) => ({
          program,
          ways: localWays(program, machines).map((way) => ({ ...way, text: wayText(way, now) })),
        })),
        rows: machines.map((entry) => machineRow(entry, now)),
      })),
      claudeOnHost: HOST_CASES.map(([name, options]) => ({ name, options, result: claudeOnHost(options.companies) })),
      seen: SEEN_MINUTES.map((minutes) => ({ lastSeenAt: ago(minutes), result: seenText(ago(minutes), now) })),
    },
  };
}

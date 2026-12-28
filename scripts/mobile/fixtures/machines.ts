/**
 * Fixtures dos computadores da pessoa (spec #501, ticket #526; ADR 0100): as respostas de `GET /api/ai/machines` e o relato do
 * computador (validados pelos schemas do contrato), os textos e as regras do web (`lib/machines`), a busca no Ollama e os pedidos
 * de baixar, parar e excluir, para o Android (#527) dizer o mesmo em cada estado: nenhum computador, ligado, desligado, sem conta e
 * não instalado. O "agora" é fixo para o "visto há".
 */
import "../css-stub";
import { claudeOnHost, localWays, machineRow, SERVICE_PROGRAM, seenText, servicesWithLocalProgram, wayText } from "../../../apps/web/src/lib/machines/machines";
import { COMPUTER_MODEL_TEXTS } from "../../../apps/web/src/lib/machines/model-texts";
import {
  computerBadges, computerConnected, computerFavoriteId, computerGroups, computerNote, computerPickerGroup, downloadTargets, favoriteComputerRows, formatGb, searchComputerRows, listedGroups, modelsSearchWords, narrowToQuery, searchCount,
} from "../../../apps/web/src/lib/machines/models";
import { formatCount, ollamaDetail, ollamaVersions } from "../../../apps/web/src/lib/machines/ollama";
import { MACHINE_TEXTS } from "../../../apps/web/src/lib/machines/texts";
import type { MachineDto, MachineModelDto } from "../../../packages/contracts/src/machines";
import { MACHINE_ERROR_MESSAGES, MACHINE_OFFLINE_AFTER_SECONDS, MACHINE_PROGRAMS, MAX_MACHINES, recommendedRamGb } from "../../../packages/contracts/src/machines";
import { OLLAMA_ERROR_MESSAGES, type OllamaModelDto, type OllamaTagDto } from "../../../packages/contracts/src/ollama-models";
import {
  machineDtoSchema, machineModelRequestSchema, machineReportResultSchema, machineReportSchema, machineRequestResultSchema, machinesSchema,
  modelOptionsSchema, ollamaSearchSchema, ollamaTagsSchema,
} from "../../../packages/contracts/src/schemas";

const NOW = "2026-12-24T12:00:00.000Z";
/** O catálogo do app que a API entrega com a lista (ADR 0093): fixo aqui, para o Android não depender de uma edição do catálogo. */
const CATALOG = [
  { id: "bonsai-2-9b", name: "Bonsai 2 9B", company: "PrismML", companyId: "prism-ml", description: "Conversa e tarefas gerais.", bytes: 2_556_640_128, ramGb: recommendedRamGb(2_556_640_128) },
  { id: "bonsai-2-4b", name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", description: "O mais leve da lista.", bytes: 1_212_103_520, ramGb: recommendedRamGb(1_212_103_520) },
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
  company: "Google", companyId: "google", bytes: gb(2.6), description: null, fit: "good", state: "available", downloadedBytes: null, failure: null, request: null,
  ...patch,
  // A memória recomendada sai do tamanho, como na API.
  ramGb: patch.ramGb ?? recommendedRamGb(patch.bytes ?? gb(2.6)),
});
const REQUESTED_AT = ago(5);
/** Cada estado de um modelo que a página mostra, num computador ligado. */
const MODELS: MachineModelDto[] = [
  model({ id: "pronto", name: "Gemma 4 E2B", state: "ready", description: "Conversa e tarefas gerais." }),
  model({ id: "baixando", name: "Gemma 4 E4B", bytes: gb(5.2), state: "downloading", downloadedBytes: gb(2.6) }),
  model({ id: "para-baixar", name: "Qwen 3 4B", company: "Alibaba", companyId: "alibaba", bytes: gb(2.5), fit: "slow", description: "Bom em código e em português." }),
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

/** Modelos que a pessoa trouxe do Ollama (`ollamaModelId`): ainda não medidos (`fit: null`), pedidos, prontos, em uso e a excluir. */
const OLLAMA_COMPANY = { company: "Ollama", companyId: "ollama" };
const OLLAMA_MODELS: MachineModelDto[] = [
  model({ id: "bonsai-2-9b", name: "Bonsai 2 9B", company: "PrismML", companyId: "prism-ml", bytes: 2_556_640_128, state: "ready", description: "Conversa e tarefas gerais." }),
  // Na lista só porque a pessoa o procurou: sem pedido e sem medida, a lixeira o tira da lista.
  model({ id: "ollama~qwen3~4b", name: "qwen3 4b", ...OLLAMA_COMPANY, bytes: gb(2.5), fit: null }),
  model({ id: "ollama~qwen3~8b", name: "qwen3 8b", ...OLLAMA_COMPANY, bytes: gb(5.2), fit: null, request: { id: 12, action: "download", requestedAt: REQUESTED_AT } }),
  model({ id: "ollama~qwen3~1.7b", name: "qwen3 1.7b", ...OLLAMA_COMPANY, bytes: gb(1.4), state: "ready" }),
  model({ id: "ollama~llama3.2~3b", name: "llama3.2 3b", ...OLLAMA_COMPANY, bytes: gb(2), state: "ready", failure: "in_use" }),
  model({ id: "ollama~gemma3~1b", name: "gemma3 1b", ...OLLAMA_COMPANY, bytes: gb(0.8), state: "ready", request: { id: 13, action: "delete", requestedAt: REQUESTED_AT } }),
];
const OLLAMA_BOX = machine({ id: ID(7), name: "oficina", models: OLLAMA_MODELS });
const OLLAMA_SECOND = machine({ id: ID(8), name: "notebook", models: [model({ id: "bonsai-2-9b", name: "Bonsai 2 9B", state: "ready" })] });
/** O computador com um pedido a mais num modelo (a resposta do `PUT`); um modelo novo do Ollama entra na lista ao ser pedido. */
const withRequest = (box: MachineDto, id: string, request: NonNullable<MachineModelDto["request"]>, added?: MachineModelDto): MachineDto =>
  machine({
    ...box,
    models: [...box.models.map((entry) => (entry.id === id ? { ...entry, request } : entry)), ...(added && !box.models.some((entry) => entry.id === added.id) ? [added] : [])],
  });
const ASKED = (id: number, action: "download" | "stop" | "delete") => ({ id, action, requestedAt: NOW });
const QWEN_Q8 = model({ id: "ollama~qwen3~8b-q8_0", name: "qwen3 8b-q8_0", ...OLLAMA_COMPANY, bytes: gb(8.9), fit: null, request: ASKED(30, "download") });

/** A busca no Ollama (`GET /api/ai/ollama-models`) e as versões da família (`.../tags`): oito versões, duas além das seis primeiras. */
const OLLAMA_FAMILIES: OllamaModelDto[] = [
  { name: "qwen3", description: "Qwen3 is the latest generation of large language models.", sizes: ["4b", "8b"], capabilities: ["tools"], downloads: 32_042_829 },
  { name: "ana/qwen-pt", description: null, sizes: [], capabilities: [], downloads: 912 },
  { name: "tiny", description: "A very small model.", sizes: ["1b"], capabilities: [], downloads: null },
  { name: "mini", description: null, sizes: [], capabilities: [], downloads: null },
];
const TAG = (tag: string, size: number): OllamaTagDto => {
  const bytes = gb(size);
  // O id sai em minúsculas (`ollamaModelId`): o registro do Ollama não diferencia.
  return { tag, id: `ollama~qwen3~${tag}`.toLowerCase(), bytes, ramGb: recommendedRamGb(bytes) };
};
const QWEN_TAGS = [TAG("4b", 2.5), TAG("8b", 5.2), TAG("1.7b", 1.4), TAG("8b-q4_K_M", 5.2), TAG("8b-q8_0", 8.9), TAG("14b", 9), TAG("30b", 19), TAG("32b", 20)];
const COUNTS = [0, 7, 800, 999, 1000, 1499, 1500, 35_000, 999_499, 999_500, 1_000_000, 1_240_000, 1_250_000, 9_960_000, 10_000_000, 32_042_829, 132_000_000];

/** Os estados da linha "Modelos no computador" e do grupo do seletor, cada um com os computadores que o produzem. */
const MODEL_CASES: [string, MachineDto[]][] = [
  ["none", []],
  ["no-models-reported", [WITH_EMPTY_LIST]],
  ["all-states", [WITH_MODELS]],
  ["offline-with-ready", [WITH_MODELS_OFF]],
  ["several", [WITH_MODELS_OFF, WITH_MODELS, READY]],
  ["ollama-and-delete", [OLLAMA_BOX]],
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

/** Os textos da janela de instalar o programa dos modelos, que só o web tem. */
const INSTALL_DIALOG_TEXTS = new Set([
  "install", "installTitle", "installSteps", "installCopy", "installWaiting", "installExpired", "installRenew", "installLoading", "installFailed", "installClose", "installAgain",
]);

/** O que o computador baixa num pedido de baixar (`MachineRequestToFulfil.model`): só partes conferidas de um endereço. */
const DOWNLOAD_SPEC = {
  id: "pedido-baixar", name: "Mistral Small", company: "Mistral", companyId: "mistral", bytes: gb(4.1), sha256: "a".repeat(64),
  source: { kind: "huggingface", repository: "mistral/small", revision: "b".repeat(40), file: "small-q4.gguf" },
};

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
      requests: [
        { id: 7, modelId: "pedido-baixar", action: "download", model: DOWNLOAD_SPEC },
        { id: 8, modelId: "pedido-parar", action: "stop", model: null },
        { id: 9, modelId: "pedido-cancelado", action: "stop", model: null },
      ],
    }),
    /** Pedir baixar ou parar de longe (`PUT .../models/:modelId/request`): o corpo e a resposta. */
    "machines-models-request": {
      download: machineModelRequestSchema.parse({ action: "download" }),
      stop: machineModelRequestSchema.parse({ action: "stop" }),
      delete: machineModelRequestSchema.parse({ action: "delete" }),
      result: machineRequestResultSchema.parse({ machine: WITH_MODELS }),
    },
    /** As recusas do pedido, como a API as escreve (`{ error, code }`): 404 para o modelo que o computador não tem, 409 para o que não cabe. */
    "machines-models-errors": {
      notOnMachine: { error: MACHINE_ERROR_MESSAGES.model_not_on_machine, code: "model_not_on_machine" },
      doesNotFit: { error: MACHINE_ERROR_MESSAGES.model_does_not_fit, code: "model_does_not_fit" },
      limitReached: { error: MACHINE_ERROR_MESSAGES.model_limit_reached, code: "model_limit_reached" },
      ollamaUnavailable: { error: OLLAMA_ERROR_MESSAGES.ollama_unavailable, code: "ollama_unavailable" },
      ollamaNotFound: { error: OLLAMA_ERROR_MESSAGES.ollama_model_not_found, code: "ollama_model_not_found" },
      ollamaNotSupported: { error: OLLAMA_ERROR_MESSAGES.ollama_model_not_supported, code: "ollama_model_not_supported" },
    },
    /**
     * Os modelos do Ollama (ADR 0100): o computador "oficina" com um modelo de cada estado novo (sem medida, pedido, pronto, em uso e
     * com o pedido de excluir), a busca, as versões e a resposta de cada pedido.
     */
    "machines-ollama": {
      before: machinesSchema.parse({ machines: [OLLAMA_BOX], catalog: CATALOG }),
      beforeTwo: machinesSchema.parse({ machines: [OLLAMA_BOX, OLLAMA_SECOND], catalog: CATALOG }),
      search: ollamaSearchSchema.parse({ models: OLLAMA_FAMILIES }),
      searchEmpty: ollamaSearchSchema.parse({ models: [] }),
      tags: ollamaTagsSchema.parse({ name: "qwen3", tags: QWEN_TAGS }),
      tagsEmpty: ollamaTagsSchema.parse({ name: "ana/qwen-pt", tags: [] }),
      /** Excluir o modelo pronto, tirar da lista o que não está no disco e baixar uma versão achada na busca, no "oficina" e no "notebook". */
      deleted: machineRequestResultSchema.parse({ machine: withRequest(OLLAMA_BOX, "bonsai-2-9b", ASKED(31, "delete")) }),
      dropped: machineRequestResultSchema.parse({ machine: withRequest(OLLAMA_BOX, "ollama~qwen3~4b", ASKED(32, "delete")) }),
      downloaded: machineRequestResultSchema.parse({ machine: withRequest(OLLAMA_BOX, QWEN_Q8.id, ASKED(30, "download"), QWEN_Q8) }),
      downloadedOnSecond: machineRequestResultSchema.parse({ machine: withRequest(OLLAMA_SECOND, QWEN_Q8.id, ASKED(30, "download"), QWEN_Q8) }),
    },
    "machines-ollama-rules": {
      now: NOW,
      counts: COUNTS.map((count) => ({ count, result: formatCount(count) })),
      details: OLLAMA_FAMILIES.map((family) => ({ name: family.name, result: ollamaDetail(family) })),
      // Cada versão com o que ela já é no computador escolhido: sem computador, no "oficina" e no "notebook".
      versions: [["none", []], ["oficina", [OLLAMA_BOX]], ["notebook", [OLLAMA_SECOND]]].map(([name, machines]) => ({
        name,
        machines,
        result: ollamaVersions({ name: "qwen3", tags: QWEN_TAGS }, computerGroups(machines as MachineDto[], now)[0]),
      })),
      targets: MODEL_CASES.concat([["ollama-two", [OLLAMA_BOX, OLLAMA_SECOND]], ["ollama-one-off", [WITH_MODELS_OFF]]]).map(([name, machines]) => ({
        name,
        machines,
        targets: downloadTargets(listedGroups(computerGroups(machines, now), CATALOG)).map((group) => group.machineId),
      })),
    },
    /** O pedido de longe pela rede: a lista de antes e a resposta de cada pedido (`PUT .../models/:modelId/request`). */
    "machines-models-asked": {
      before: machinesSchema.parse({ machines: [NO_REQUESTS], catalog: CATALOG }),
      download: machineRequestResultSchema.parse({ machine: asked("para-baixar", { id: 10, action: "download", requestedAt: NOW }) }),
      stop: machineRequestResultSchema.parse({ machine: asked("baixando", { id: 11, action: "stop", requestedAt: NOW }) }),
    },
    "machines-models-list": machinesSchema.parse({ machines: [WITH_MODELS_OFF, WITH_MODELS, READY], catalog: CATALOG }),
    "machines-models-texts": {
      // O celular não instala o programa dos modelos (`docs/mobile-parity.md`): os textos da janela de instalar ficam de fora.
      // `installOffer` e `installSystems` o Android também diz, ao lado do texto que ele escreve no lugar da janela.
      ...Object.fromEntries(
        Object.entries(COMPUTER_MODEL_TEXTS).filter(([name, value]) => typeof value !== "function" && !INSTALL_DIALOG_TEXTS.has(name)),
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
        needs: COMPUTER_MODEL_TEXTS.needs("2,6", 8),
        statusDownloading: COMPUTER_MODEL_TEXTS.statusDownloading("1,3", "2,6", 50),
        downloadLabel: COMPUTER_MODEL_TEXTS.downloadLabel("Qwen 3 4B", "2,5", "estação"),
        stopLabel: COMPUTER_MODEL_TEXTS.stopLabel("Qwen 3 4B", "estação"),
        cancelLabel: COMPUTER_MODEL_TEXTS.cancelLabel("Qwen 3 4B", "estação"),
        deleteLabel: COMPUTER_MODEL_TEXTS.deleteLabel("Qwen 3 4B", "estação"),
        deleteLabelAlone: COMPUTER_MODEL_TEXTS.deleteLabel("Qwen 3 4B", null),
        dropLabel: COMPUTER_MODEL_TEXTS.dropLabel("qwen3 4b", "estação"),
        deleteQuestion: COMPUTER_MODEL_TEXTS.deleteQuestion("Qwen 3 4B"),
        deleteWarning: COMPUTER_MODEL_TEXTS.deleteNote("2,5", "estação"),
        requested: COMPUTER_MODEL_TEXTS.requested("Qwen 3 4B"),
        stopRequested: COMPUTER_MODEL_TEXTS.stopRequested("Qwen 3 4B"),
        deleteRequested: COMPUTER_MODEL_TEXTS.deleteRequested("Qwen 3 4B"),
        ollamaSizes: COMPUTER_MODEL_TEXTS.ollamaSizes("4b, 8b"),
        ollamaDownloads: COMPUTER_MODEL_TEXTS.ollamaDownloads("1,2 mi"),
        ollamaVersionsOf: COMPUTER_MODEL_TEXTS.ollamaVersionsOf("qwen3"),
        ollamaMore: COMPUTER_MODEL_TEXTS.ollamaMore(2),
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

import { type MachineCatalogModelDto, type MachineDto, type MachineModelDto, type MachineRequestAction, ollamaModelRef } from "@repo/contracts";
import { matchesTerms, searchTerms } from "@/lib/model-picker/rules";
import { seenText } from "./machines";
import { COMPUTER_MODEL_TEXTS as TEXTS } from "./model-texts";

/**
 * As regras dos modelos que o computador roda na página "Provedores" e no seletor (spec #524, ticket #532; ADR 0098). Funções puras,
 * sem React, para o Android as reproduzir pelas fixtures. O web lê o que o computador relatou e pede, de longe, baixar, parar ou
 * excluir; o modelo pronto se escolhe no seletor da conversa (ADR 0093).
 */

/** O id da linha "Modelos no computador" entre os serviços da página. */
export const COMPUTER_MODELS_ID = "computer-models";

/** `1,3`: gigabytes (10^9 bytes) com vírgula e uma casa. */
export function formatGb(bytes: number): string {
  return (bytes / 1e9).toFixed(1).replace(".", ",");
}

/** Um botão de um modelo: baixar, parar o que baixa, cancelar o pedido que o computador ainda não leu ou excluir. */
export interface ModelAction {
  kind: MachineRequestAction;
  /** O nome acessível do botão. */
  label: string;
  /** O texto que ele mostra. */
  text: string;
}

/** Um modelo num computador, pronto para a tela. */
export interface ComputerModel {
  /** `computador|modelo`: único na página. */
  key: string;
  machineId: string;
  machineName: string;
  id: string;
  name: string;
  company: string;
  companyId: string;
  bytes: number;
  /** Uma frase sobre para que serve; `null` no que veio do Ollama. */
  description: string | null;
  /** "2,6 GB no disco, 8 GB de RAM recomendados". */
  needs: string;
  state: MachineModelDto["state"];
  ready: boolean;
  /** Só enquanto baixa: 0 a 99. */
  percent: number | null;
  /** Se roda bem, quanto já baixou ou que está pronto; `null` enquanto nenhum computador mediu o modelo. */
  status: string | null;
  action: ModelAction | null;
  /** Excluir o arquivo do computador ou, no que veio do Ollama e não está no disco, tirá-lo da lista. */
  discard: ModelAction | null;
  /** O pedido de longe que o computador ainda não leu, em palavras. */
  pending: string | null;
  /** Por que o último pedido não andou e o que fazer. */
  failure: string | null;
}

/** Um computador com o que ele tem de modelos. */
export interface ComputerGroup {
  machineId: string;
  machineName: string;
  online: boolean;
  /** "ligado" ou "desligado, visto há 2 h". */
  status: string;
  models: ComputerModel[];
}

const percentOf = (model: MachineModelDto): number | null =>
  model.state === "downloading" && model.downloadedBytes !== null
    ? Math.min(99, Math.floor((model.downloadedBytes / model.bytes) * 100))
    : null;

function pendingText(model: MachineModelDto, online: boolean): string | null {
  switch (model.request?.action) {
    case undefined: return null;
    case "download": return online ? TEXTS.requestDownloadOn : TEXTS.requestDownloadOff;
    case "stop": return online ? TEXTS.requestStopOn : TEXTS.requestStopOff;
    case "delete": return online ? TEXTS.requestDeleteOn : TEXTS.requestDeleteOff;
  }
}

function actionOf(model: MachineModelDto, machine: string | null): ModelAction | null {
  const size = formatGb(model.bytes);
  if (model.request?.action === "delete") return null;
  // Parar um download que o computador relata espera ele ler; cancelado antes de começar, dá para pedir de novo já.
  if (model.request?.action === "stop" && model.state === "downloading") return null;
  if (model.request?.action === "download") return { kind: "stop", label: TEXTS.cancelLabel(model.name, machine), text: TEXTS.cancelRequest };
  if (model.state === "downloading") return { kind: "stop", label: TEXTS.stopLabel(model.name, machine), text: TEXTS.stop };
  if (model.state === "available" && model.fit !== "no") return { kind: "download", label: TEXTS.downloadLabel(model.name, size, machine), text: TEXTS.download };
  return null;
}

function discardOf(model: MachineModelDto, machine: string | null): ModelAction | null {
  if (model.request?.action === "delete") return null;
  if (model.state === "ready") return { kind: "delete", label: TEXTS.deleteLabel(model.name, machine), text: TEXTS.deleteModel };
  // O sugerido fica sempre na lista; o do Ollama só está nela porque a pessoa o pediu.
  if (model.state !== "available" || model.request?.action === "download" || !ollamaModelRef(model.id)) return null;
  return { kind: "delete", label: TEXTS.dropLabel(model.name, machine), text: TEXTS.deleteModel };
}

function statusOf(model: MachineModelDto): string | null {
  if (model.state === "ready") return TEXTS.statusReady;
  if (model.state === "downloading") {
    return TEXTS.statusDownloading(formatGb(model.downloadedBytes ?? 0), formatGb(model.bytes), percentOf(model) ?? 0);
  }
  return model.fit && TEXTS.fit[model.fit];
}

/** Primeiro o que a pessoa já tem, depois o que ela pediu do Ollama e, por fim, as sugestões. */
const rankOf = (model: MachineModelDto): number => (model.state === "ready" ? 0 : model.description === null ? 1 : 2);

/** Os computadores com modelos, os ligados primeiro, e os modelos de cada um (`rankOf`; no empate, a ordem da API). Computador sem modelo não é grupo. */
export function computerGroups(machines: readonly MachineDto[], now: Date): ComputerGroup[] {
  const withModels = machines.filter((machine) => machine.models.length > 0);
  const ordered = [...withModels.filter((machine) => machine.online), ...withModels.filter((machine) => !machine.online)];
  const several = ordered.length > 1;
  return ordered.map((machine) => ({
    machineId: machine.id,
    machineName: machine.name,
    online: machine.online,
    status: machine.online ? TEXTS.machineOn : TEXTS.machineOff(seenText(machine.lastSeenAt, now)),
    models: machine.models.toSorted((a, b) => rankOf(a) - rankOf(b)).map((model): ComputerModel => {
      const pending = pendingText(model, machine.online);
      return {
        key: `${machine.id}|${model.id}`,
        machineId: machine.id,
        machineName: machine.name,
        id: model.id,
        name: model.name,
        company: model.company,
        companyId: model.companyId,
        bytes: model.bytes,
        description: model.description,
        needs: TEXTS.needs(formatGb(model.bytes), model.ramGb),
        state: model.state,
        ready: model.state === "ready",
        percent: percentOf(model),
        status: statusOf(model),
        action: actionOf(model, several ? machine.name : null),
        discard: discardOf(model, several ? machine.name : null),
        pending,
        failure: model.failure && !pending ? TEXTS.failure[model.failure] : null,
      };
    }),
  }));
}

/** O grupo que mostra o catálogo antes de um computador relatar os modelos dele: não é de computador nenhum. */
const CATALOG_MACHINE = "";
export const isCatalogGroup = (group: Pick<ComputerGroup, "machineId">): boolean => group.machineId === CATALOG_MACHINE;

/** O que a linha lista: os modelos de cada computador ou, sem nenhum relatado, os do catálogo, para a pessoa ver o que dá para baixar. */
export function listedGroups(groups: readonly ComputerGroup[], catalog: readonly MachineCatalogModelDto[]): ComputerGroup[] {
  if (groups.length > 0 || catalog.length === 0) return [...groups];
  return [{
    machineId: CATALOG_MACHINE, machineName: "", online: false, status: "",
    models: catalog.map(({ ramGb, ...model }): ComputerModel => ({
      ...model, key: `|${model.id}`, machineId: CATALOG_MACHINE, machineName: "", state: "available", ready: false, percent: null,
      needs: TEXTS.needs(formatGb(model.bytes), ramGb), status: null,
      action: { kind: "download", label: TEXTS.downloadLabel(model.name, formatGb(model.bytes), null), text: TEXTS.download },
      discard: null, pending: null, failure: null,
    })),
  }];
}

/** Os computadores em que dá para baixar um modelo novo: os ligados ou, sem nenhum, os que ainda leem o pedido quando ligarem. */
export function downloadTargets(groups: readonly ComputerGroup[]): ComputerGroup[] {
  const real = groups.filter((group) => !isCatalogGroup(group));
  const online = real.filter((group) => group.online);
  return online.length > 0 ? online : real;
}

/** Um selo da linha: o nome do modelo pronto, "2 prontos" ou "Baixando 42%". */
export interface ComputerBadge {
  icon?: "computer";
  text: string;
}

/**
 * Os selos da linha fechada. Conta só o que está num computador ligado (o desligado não roda nada agora). Sem nada pronto nem
 * baixando, a linha convida a baixar.
 */
export function computerBadges(groups: readonly ComputerGroup[]): ComputerBadge[] {
  const live = groups.filter((group) => group.online).flatMap((group) => group.models);
  const ready = [...new Set(live.filter((model) => model.ready).map((model) => model.name))];
  const downloading = live.filter((model) => model.state === "downloading");
  const badges: ComputerBadge[] = [];
  if (ready.length > 0) badges.push({ icon: "computer", text: TEXTS.badgeReady(ready.length, ready[0] ?? "") });
  if (downloading.length > 0) badges.push({ text: TEXTS.badgeDownloading(downloading[0]?.percent ?? 0, downloading.length) });
  if (badges.length > 0) return badges;
  if (groups.some((group) => group.models.some((model) => model.ready))) return [{ icon: "computer", text: TEXTS.badgeOff }];
  return [{ text: TEXTS.badgeIdle }];
}

/** A linha entra em "Ligados" quando algum modelo está pronto num computador ligado. */
export function computerConnected(groups: readonly ComputerGroup[]): boolean {
  return groups.some((group) => group.online && group.models.some((model) => model.ready));
}

/** A nota de cima da linha aberta. `computers` é quantos computadores a pessoa tem na lista, com ou sem modelos. */
export function computerNote(groups: readonly ComputerGroup[], computers: number): string {
  if (groups.every(isCatalogGroup)) return computers === 0 ? TEXTS.noteInstall : TEXTS.noteNoModels;
  return groups.length === 1 ? TEXTS.noteOne(groups[0]?.machineName ?? "") : TEXTS.noteMany;
}

/** O que a busca de serviços lê da linha, além do nome dela: "local baixar" e o nome de cada modelo. */
export function modelsSearchWords(groups: readonly ComputerGroup[]): string {
  const names = [...new Set(groups.flatMap((group) => group.models.map((model) => model.name)))];
  return [TEXTS.searchWords, ...names].join(" ");
}

const termsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);
const wordsOf = (name: string) => name.toLowerCase().split(/[\s()-]+/).filter(Boolean);

/** Buscando o nome de um modelo, a linha lista só os que casam; se nenhum nome casa (a busca achou a linha), lista todos. */
export function narrowToQuery(groups: readonly ComputerGroup[], query: string): ComputerGroup[] {
  const terms = termsOf(query);
  const matches = (model: ComputerModel) => {
    const words = wordsOf(model.name);
    return terms.length > 0 && terms.every((term) => words.some((word) => word.startsWith(term)));
  };
  if (!groups.some((group) => group.models.some(matches))) return [...groups];
  return groups.flatMap((group) => {
    const models = group.models.filter(matches);
    return models.length > 0 ? [{ ...group, models }] : [];
  });
}

/** Quantos modelos a linha mostra para a busca: a contagem soma os modelos que casaram, não a linha. */
export function searchCount(groups: readonly ComputerGroup[], query: string): number {
  return narrowToQuery(groups, query).reduce((sum, group) => sum + group.models.length, 0);
}

/** Uma linha da aba "Computador" do seletor de modelo. */
export interface ComputerPickerRow {
  key: string;
  /** Vazio num modelo do catálogo, sem computador nenhum. */
  machineId: string;
  /** O id do modelo no catálogo do app (`MachineModelDto.id`). */
  modelId: string;
  name: string;
  companyId: string;
  /** Na conversa, um modelo instalado num computador ligado se escolhe; os demais só se veem. */
  selectable: boolean;
  /** O id nos favoritos; `null` no que não se guarda: o que falta instalar e, fora da conversa, todos. */
  favoriteId: string | null;
  /** Por que um modelo instalado não se escolhe: o computador está desligado. */
  reason: string | null;
  /** "2,6 GB", o computador quando há mais de um ou ele está desligado, e "para baixar" ou "baixando, 42%". */
  detail: string;
}

export interface ComputerPickerGroup {
  title: string;
  /** O que a folha diz sob o título: onde escolher esses modelos, ou, na conversa, que a mensagem vai ao computador; e onde baixar. */
  explanation: string;
  rows: ComputerPickerRow[];
}

/** O id de um modelo do computador nos favoritos do aparelho: vale para aquele modelo naquele computador. */
export function computerFavoriteId({ machineId, modelId }: { machineId: string; modelId: string }): string {
  return `computer|${machineId}|${modelId}`;
}

/** Os modelos do computador que a pessoa guardou nos favoritos, na ordem em que os guardou. O que saiu do computador some. */
export function favoriteComputerRows(group: ComputerPickerGroup | null | undefined, favorites: readonly string[]): ComputerPickerRow[] {
  return favorites.flatMap((id) => group?.rows.find((row) => row.favoriteId === id) ?? []);
}

/** A busca do seletor nas linhas do computador: cada termo é um trecho de "empresa nome", na ordem da lista. */
export function searchComputerRows(rows: readonly ComputerPickerRow[], query: string): ComputerPickerRow[] {
  const terms = searchTerms(query);
  return rows.filter((row) => matchesTerms(`${row.companyId} ${row.name}`, terms));
}

const PICKER_STATES: readonly MachineModelDto["state"][] = ["ready", "downloading", "available"];

/**
 * Os modelos que cada computador tem ou pode instalar (o que não cabe nele fica de fora), os instalados primeiro; sem computador
 * com modelos, os do catálogo; `null` sem nada para mostrar. `choosable` é o seletor da conversa: ali o modelo instalado num
 * computador ligado se escolhe (ADR 0093); nos outros seletores (o modelo padrão, os agentes) só se vê.
 */
export function computerPickerGroup(
  machines: readonly MachineDto[], catalog: readonly MachineCatalogModelDto[], choosable = false,
): ComputerPickerGroup | null {
  const usable = machines
    .map((machine) => ({ machine, models: machine.models.filter((model) => model.state !== "available" || model.fit !== "no") }))
    .filter(({ models }) => models.length > 0);
  if (usable.length === 0) {
    // Um computador que já relatou modelos, e nenhum cabe nele, não volta a oferecer o catálogo.
    if (catalog.length === 0 || machines.some((machine) => machine.models.length > 0)) return null;
    return {
      title: TEXTS.pickerTitle,
      explanation: TEXTS.pickerNeedsApp,
      rows: catalog.map((model) => ({
        key: `${CATALOG_MACHINE}|${model.id}`, machineId: CATALOG_MACHINE, modelId: model.id, name: model.name, companyId: model.companyId,
        selectable: false, favoriteId: null, reason: null, detail: TEXTS.pickerDetail(formatGb(model.bytes), null, false, TEXTS.pickerToInstall),
      })),
    };
  }
  const ordered = [...usable.filter(({ machine }) => machine.online), ...usable.filter(({ machine }) => !machine.online)];
  const rows = PICKER_STATES.flatMap((state) => ordered.flatMap(({ machine, models }) =>
    models.filter((model) => model.state === state).map((model): ComputerPickerRow => {
      const ready = state === "ready";
      const progress = ready ? null : state === "downloading" ? TEXTS.pickerDownloading(percentOf(model) ?? 0) : TEXTS.pickerToInstall;
      return {
        key: `${machine.id}|${model.id}`,
        machineId: machine.id,
        modelId: model.id,
        name: model.name,
        companyId: model.companyId,
        selectable: choosable && ready && machine.online,
        favoriteId: choosable && ready ? computerFavoriteId({ machineId: machine.id, modelId: model.id }) : null,
        reason: choosable && ready && !machine.online ? TEXTS.pickerOffline : null,
        detail: TEXTS.pickerDetail(formatGb(model.bytes), ordered.length > 1 ? machine.name : null, !machine.online, progress),
      };
    })));
  const explanation = choosable ? TEXTS.pickerChoosable : TEXTS.pickerExplanation;
  const toInstall = usable.some(({ models }) => models.some((model) => model.state === "available"));
  return { title: TEXTS.pickerTitle, explanation: toInstall ? `${explanation} ${TEXTS.pickerInstall}` : explanation, rows };
}

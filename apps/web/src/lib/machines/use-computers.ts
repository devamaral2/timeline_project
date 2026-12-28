import type { MachineCatalogModelDto, MachineDto, MachineRequestAction } from "@repo/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { listMachines, requestMachineModel } from "@/lib/api/machines";
import { COMPUTER_MODEL_TEXTS as TEXTS } from "./model-texts";
import { computerGroups, downloadTargets, listedGroups } from "./models";

/** De quanto em quanto se relê os computadores: o "ligado" e o "visto há" mudam sozinhos. */
const POLL_MS = 30_000;
/** Enquanto um modelo baixa ou um pedido espera o computador, o estado muda mais depressa. */
const BUSY_POLL_MS = 5000;
/** Com a janela de instalar aberta, a pessoa espera ver o computador entrar. */
const INSTALL_POLL_MS = 2000;

/** O que a página sabe dos computadores: ainda lendo, não deu para ler, ou a lista (que pode ser vazia). */
export type MachinesState = { status: "loading" } | { status: "error" } | { status: "ready"; machines: readonly MachineDto[]; catalog: readonly MachineCatalogModelDto[] };

/** Um modelo a pedir: o da lista ou um achado na busca do Ollama. */
export interface WantedModel {
  id: string;
  name: string;
}

export interface UseComputersOptions {
  enabled: boolean;
  onExpired: () => void;
  announce: (text: string) => void;
}

const keyOf = (machineId: string, modelId: string) => `${machineId}|${modelId}`;
const NONE: readonly MachineDto[] = [];

function failureText(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return TEXTS.requestFailed;
  switch (error.code) {
    case "model_does_not_fit": return TEXTS.requestDoesNotFit;
    case "model_limit_reached": return TEXTS.requestLimit;
    case "ollama_unavailable":
    case "ollama_model_not_found":
    case "ollama_model_not_supported": return TEXTS.ollamaErrors[error.code];
    default: return error.kind === "not_found" ? TEXTS.requestGone : TEXTS.requestFailed;
  }
}

/**
 * Os computadores da pessoa e o que se pede a eles de longe (ADR 0090 e 0100): a leitura repetida, os pedidos de baixar, parar e
 * excluir, e a instalação do programa num computador novo, com o modelo que a pessoa clicou baixando assim que ele entra.
 */
export function useComputers({ enabled, onExpired, announce }: UseComputersOptions) {
  const [state, setState] = useState<MachinesState>({ status: "loading" });
  const [now, setNow] = useState(() => new Date());
  /** Os pedidos a caminho (`computador|modelo`) e a falha do último de cada modelo. */
  const [sending, setSending] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  /** A janela de instalar: os computadores que já estavam ligados ao abrir e o modelo que baixa quando o novo entrar. */
  const [install, setInstall] = useState<{ known: readonly string[]; wanted: WantedModel | null } | null>(null);

  // Só a seção dos computadores mostra a falha: um erro aqui não derruba a página.
  const load = useCallback(async () => {
    try {
      const { machines, catalog } = await listMachines();
      setState({ status: "ready", machines, catalog });
      setNow(new Date());
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return onExpired();
      // Uma falha na releitura por trás mantém a lista que já está na tela.
      setState((current) => (current.status === "ready" ? current : { status: "error" }));
    }
  }, [onExpired]);

  const machines = state.status === "ready" ? state.machines : NONE;
  const groups = useMemo(() => listedGroups(computerGroups(machines, now), state.status === "ready" ? state.catalog : []), [machines, now, state]);
  const targets = useMemo(() => downloadTargets(groups), [groups]);

  const busy = machines.some((machine) => machine.models.some((model) => model.state === "downloading" || model.request !== null));
  const every = install ? INSTALL_POLL_MS : busy ? BUSY_POLL_MS : POLL_MS;
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => void load(), every);
    return () => window.clearInterval(timer);
  }, [enabled, every, load]);

  const change = useCallback((update: (list: readonly MachineDto[]) => readonly MachineDto[]) => {
    setState((current) => (current.status === "ready" ? { ...current, machines: update(current.machines) } : current));
  }, []);

  /** Pede ao computador, de longe. Ele lê o pedido no próximo relato dele. Devolve se o pedido foi aceito. */
  const ask = useCallback(async (machineId: string, model: WantedModel, action: MachineRequestAction): Promise<boolean> => {
    const key = keyOf(machineId, model.id);
    setSending((current) => new Set(current).add(key));
    setErrors(({ [key]: _gone, ...rest }) => rest);
    announce("");
    try {
      const { machine } = await requestMachineModel(machineId, model.id, action);
      change((list) => list.map((entry) => (entry.id === machine.id ? machine : entry)));
      setNow(new Date());
      announce({ download: TEXTS.requested, stop: TEXTS.stopRequested, delete: TEXTS.deleteRequested }[action](model.name));
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onExpired();
        return false;
      }
      setErrors((current) => ({ ...current, [key]: failureText(error) }));
      // O computador mudou de lista (ou o modelo não cabe mais): a lista de agora é a que vale.
      if (error instanceof ApiRequestError && (error.kind === "not_found" || error.code === "model_does_not_fit")) void load();
      return false;
    } finally {
      setSending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }, [announce, change, load, onExpired]);

  /** Baixa no computador pedido; sem computador nenhum, abre a instalação e o download fica para quando ele entrar. */
  const openInstall = useCallback((wanted: WantedModel | null) => {
    setInstall({ known: machines.filter((machine) => machine.online).map((machine) => machine.id), wanted });
  }, [machines]);

  // O computador novo entrou quando aparece ligado e já disse o que tem de modelos.
  const arrived = install && machines.find((machine) => machine.online && machine.models.length > 0 && !install.known.includes(machine.id));
  useEffect(() => {
    if (!install || !arrived) return;
    setInstall(null);
    if (install.wanted) void ask(arrived.id, install.wanted, "download");
    else announce(TEXTS.installed(arrived.name));
  }, [announce, arrived, ask, install]);

  return {
    state, now, machines, groups, targets, sending, errors, load, ask, install, openInstall,
    online: machines.some((machine) => machine.online && machine.models.length > 0),
    closeInstall: useCallback(() => setInstall(null), []),
    retry: useCallback(() => {
      setState({ status: "loading" });
      void load();
    }, [load]),
    forget: useCallback((id: string) => change((list) => list.filter((entry) => entry.id !== id)), [change]),
  };
}

export type Computers = ReturnType<typeof useComputers>;

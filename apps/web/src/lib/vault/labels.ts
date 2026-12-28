import { isCustomProviderId } from "@repo/contracts/custom-providers";
import type { ProviderDto } from "@repo/contracts/providers";
import type { VaultEntryDto, VaultKeyDto, VaultKeyStatus } from "@repo/contracts/vault";
import { COMPOSIO_SERVICE } from "@/lib/providers/services";
import { VAULT_TEXTS as TEXTS } from "./texts";

/**
 * Nomes mostrados dos servicos do vault. A lista do contrato pode crescer (os provedores de modelos entram pela spec
 * #434): o que nao tiver nome aqui aparece com o proprio nome do contrato, sem sumir da tela.
 */
export const VAULT_SERVICE_LABELS: Readonly<Record<string, string>> = {
  openrouter: "OpenRouter",
  anthropic: "Anthropic",
  openai: "OpenAI",
  composio: "Composio",
  exa: "Exa",
  firecrawl: "Firecrawl",
  github: "GitHub",
  "ai-memory": "ai-memory",
};

export function vaultServiceLabel(name: string): string {
  return VAULT_SERVICE_LABELS[name] ?? name;
}

/** A página onde se salva a chave de um serviço. */
export function vaultKeyPlace(name: string): string {
  return name === COMPOSIO_SERVICE || isCustomProviderId(name) ? TEXTS.connectionsPlace : TEXTS.providersPlace;
}

/** Uma chave salva, com o nome do servico que a tela mostra. */
export interface SavedKey extends VaultEntryDto<string> {
  label: string;
}

/** Tudo o que a pessoa salvou: as chaves da lista do vault e as dos provedores (os do catalogo e os que ela acrescentou), sem repetir e em ordem de nome. */
export function savedKeys(entries: readonly VaultEntryDto[], providers: readonly Pick<ProviderDto, "id" | "name" | "current" | "candidate">[]): SavedKey[] {
  const known = new Set<string>(entries.map((entry) => entry.name));
  return [
    ...entries.map((entry) => ({ ...entry, label: vaultServiceLabel(entry.name) })),
    ...providers.filter((provider) => !known.has(provider.id))
      .map(({ id, name, current, candidate }) => ({ name: id, label: name, current, candidate })),
  ]
    .filter((entry) => entry.current !== null || entry.candidate !== null)
    .sort((left, right) => left.label.localeCompare(right.label, "pt-BR"));
}

/** "Conferindo…", "Válida", "Recusada" ou, quando o worker desistiu, que o serviço não respondeu. */
export function vaultStatusLabel(key: Pick<VaultKeyDto, "status" | "checkFailed">): string {
  if (key.status === "checking") return key.checkFailed ? "Sem resposta do serviço" : "Conferindo…";
  return key.status === "valid" ? "Válida" : "Recusada";
}

/** A situação que a tela pinta (e que o leitor de tela anuncia quando muda). */
export function vaultStatusTone(status: VaultKeyStatus, checkFailed: boolean): "checking" | "valid" | "rejected" | "failed" {
  if (status === "checking" && checkFailed) return "failed";
  return status;
}

/** Ainda pode mudar sozinha: conferindo, com o worker ainda tentando. */
export function vaultEntryPending(entry: Pick<SavedKey, "current" | "candidate">): boolean {
  return [entry.current, entry.candidate].some((key) => key?.status === "checking" && !key.checkFailed);
}

/** Quanto esperar depois do limite de gravacao, a partir de `retryAfterSeconds`. */
export function vaultWaitLabel(seconds: number | null): string {
  if (seconds === null) return "um pouco";
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? "1 minuto" : `${minutes} minutos`;
}

/** As mudancas de situacao entre duas leituras da lista, para o leitor de tela anunciar. */
export function vaultStatusAnnouncements(previous: readonly SavedKey[], next: readonly SavedKey[]): string[] {
  const before = new Map(previous.map((entry) => [entry.name, entry]));
  const messages: string[] = [];
  for (const entry of next) {
    const old = before.get(entry.name);
    if (!old) continue;
    const service = entry.label;
    const oldCandidate = old.candidate;
    const candidate = entry.candidate;
    const oldCurrent = old.current;
    const current = entry.current;

    if (candidate && oldCandidate && signature(candidate) !== signature(oldCandidate)) {
      if (candidate.status === "rejected") {
        messages.push(
          current
            ? `${service}: a chave nova foi recusada. A chave anterior continua valendo.`
            : `${service}: chave recusada.`,
        );
      } else if (candidate.status === "valid") {
        messages.push(`${service}: chave válida.`);
      } else if (candidate.status === "checking" && candidate.checkFailed) {
        messages.push(`${service}: o serviço não respondeu à chave nova.`);
      } else {
        messages.push(`${service}: ${vaultStatusLabel(candidate)}.`);
      }
      continue;
    }

    if (oldCandidate && !candidate && current?.status === "valid" && signature(current) !== signature(oldCurrent)) {
      messages.push(`${service}: chave válida${current.lastFour ? `, ${TEXTS.lastFour(current.lastFour)}` : ""}.`);
      continue;
    }

    if (current && oldCurrent && signature(current) !== signature(oldCurrent)) {
      if (current.status === "rejected") messages.push(`${service}: a chave em uso foi recusada pelo serviço.`);
      else if (current.status === "valid") messages.push(`${service}: chave válida.`);
      else messages.push(`${service}: ${vaultStatusLabel(current)}.`);
    }
  }
  return messages;
}

function signature(key: VaultKeyDto | null): string {
  return key ? `${key.status}:${key.checkFailed ? "1" : "0"}:${key.lastFour ?? ""}` : "";
}

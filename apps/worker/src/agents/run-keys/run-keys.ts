import { type AgentCapability, type AgentRunSetup, type AnyAgentTool, RunFailedError } from "@repo/agents";
import { MODEL_KEY_REFUSED_CODE, MODEL_NO_CREDIT_CODE } from "@repo/contracts";
import type { VaultKeyName } from "@repo/contracts/vault";
import type { VaultKeyStore } from "@repo/domain";
import { type LogSink, maskLogs, SecretMask } from "@repo/runtime";
import { openSecret, VaultError, type VaultKeyring, VaultUnknownVersionError } from "@repo/vault/open";
import type { CapabilityWithWrites } from "../general-agent/capabilities/write-tools";

/**
 * A **porta unica** das chaves da pessoa dona de uma execucao (spec #435, ADR 0066). Uma por execucao, com o `userId` da execucao
 * e nunca o de um argumento: a chave e lida do vault so quando alguem a pede, vive na memoria ate o `dispose` e entra na mascara,
 * que a tira de tudo o que a execucao grava ou mostra. Quem abre o texto cifrado e so o worker.
 *
 * Quem acrescentar um uso de chave: peca-a com `get`, entregue-a so a um cliente HTTP (nunca a variavel de ambiente, linha de
 * comando, processo filho, computador da pessoa ou instrucao do modelo), mascare o que o servico devolver (`mask`) e, se ele a
 * recusar, chame `refused` e lance o erro que voltar.
 */

/** O nome da chave no vault: um dos servicos ou o id de um provedor do catalogo (spec #434). */
export type RunKeyName = VaultKeyName | (string & {});

const SERVICE_NAMES: Readonly<Record<string, string>> = {
  openrouter: "OpenRouter",
  anthropic: "Anthropic",
  openai: "OpenAI",
  composio: "Composio",
  exa: "Exa",
  firecrawl: "Firecrawl",
  github: "GitHub",
  "ai-memory": "ai-memory",
};

/** O nome que a pessoa conhece de um servico do vault; o de um provedor do catalogo e o id dele. */
export const serviceName = (service: RunKeyName): string => SERVICE_NAMES[service] ?? service;

/**
 * O servico nao aceita a chave da pessoa: a execucao falha, sem nova tentativa, dizendo qual e o que fazer. Com
 * `modelProvider` (o nome do provedor do modelo), o texto leva o `code` proprio. A chave do Composio se salva em Conexões; as demais, em Provedores.
 */
export class VaultKeyRefusedError extends RunFailedError {
  constructor(
    readonly service: RunKeyName,
    modelProvider?: string,
  ) {
    super(
      modelProvider === undefined
        ? `O serviço ${serviceName(service)} recusou a sua chave. Salve outra em Configurações → ${service === "composio" ? "Conexões" : "Provedores"}.`
        : `${MODEL_KEY_REFUSED_CODE}: O provedor ${modelProvider} recusou a sua chave. Salve outra em Configurações → Provedores.`,
      false,
    );
    this.name = "VaultKeyRefusedError";
  }
}

/** O provedor do modelo aceita a chave da pessoa, mas ela esta sem credito ou no limite de gasto: a execucao falha, sem nova tentativa. */
export class ModelNoCreditError extends RunFailedError {
  constructor(
    readonly service: RunKeyName,
    provider: string,
  ) {
    super(
      `${MODEL_NO_CREDIT_CODE}: A sua chave do provedor ${provider} está sem crédito ou chegou ao limite de gasto. Aumente o limite no site do provedor ou escolha outro modelo.`,
      false,
    );
    this.name = "ModelNoCreditError";
  }
}

/**
 * A chave da pessoa esta cifrada com uma versao do par que este worker nao tem (um banco restaurado de antes da troca, ou a
 * anterior retirada cedo): a chave existe, e nao e "sem chave". A execucao falha, sem nova tentativa, e a chave nao e marcada.
 */
export class VaultKeyVersionUnavailableError extends RunFailedError {
  constructor(
    readonly service: RunKeyName,
    readonly keyVersion: number,
    /** O nome que a pessoa conhece: o do servico ou o do provedor do modelo. */
    label: string = serviceName(service),
  ) {
    super(
      `Não consegui abrir a sua chave do ${label}: ela foi salva com a versão ${keyVersion} do par do Vault, que este servidor não tem. Avise quem administra o app.`,
      false,
    );
    this.name = "VaultKeyVersionUnavailableError";
  }
}

export interface RunKeys {
  /** A dona da execucao e de tudo o que esta porta entrega. */
  readonly userId: string;
  /** A mascara da execucao: os valores carregados por ela e os registrados com `mask.add`. */
  readonly mask: SecretMask;
  /**
   * Aborta na primeira recusa (`VaultKeyRefusedError`), na falta de credito no provedor do modelo (`ModelNoCreditError`) ou na primeira chave de uma versao que o worker nao tem
   * (`VaultKeyVersionUnavailableError`): entra no sinal do laco do agente.
   */
  readonly signal: AbortSignal;
  /**
   * A chave da pessoa para o servico; `undefined` quando ela nao tem nenhuma em uso. Lanca (e a execucao falha) se a chave dela
   * ja esta recusada ou nao pode ser aberta: nunca se troca em silencio pela chave de outro, nem se trata como sem chave. Com
   * `tolerateRefusal`, a recusada ainda lanca, mas nao derruba a execucao: e para o que ela pode deixar de usar, dizendo.
   */
  get(service: RunKeyName, options?: { modelProvider?: string; tolerateRefusal?: boolean }): Promise<string | undefined>;
  /** Poe na mascara e nos logs um segredo que a execucao usa sem sair do vault (a chave do app do uso gratis, spec #436). */
  hide(value: string): void;
  /**
   * O servico recusou a chave que `get` entregou: marca-a como recusada (so se ainda for a mesma linha), aborta `signal` e
   * devolve o erro a lancar. Sem chave entregue por esta porta, nao faz nada e devolve `undefined`. Com `tolerateRefusal`,
   * marca e devolve sem abortar.
   */
  refused(service: RunKeyName, options?: { tolerateRefusal?: boolean }): Promise<VaultKeyRefusedError | undefined>;
  /** O provedor do modelo diz que a chave esta sem credito: aborta `signal` e devolve o erro a lancar. A chave segue valendo. */
  noCredit(service: RunKeyName): ModelNoCreditError;
  /** O modelo desta execucao deixou de responder e repetir nao adianta (o computador da pessoa saiu do ar): aborta `signal` com o motivo. */
  lost<E extends RunFailedError>(error: E): E;
  /** Esquece as chaves e desliga a mascara. Depois disto a porta nao entrega mais nada. */
  dispose(): void;
}

export type OpenRunKeys = (run: { userId: string }) => RunKeys;

export interface RunKeysOptions {
  store: Pick<VaultKeyStore, "findUsable" | "list" | "refuseCurrent">;
  /** O chaveiro que `takeVaultKeyring` montou na subida; sem ele nenhuma chave salva abre. */
  keyring?: VaultKeyring;
  logger: LogSink;
  clock?: () => Date;
}

interface Loaded {
  value: string;
  /** A linha usada: so ela pode ser marcada como recusada. */
  id: string;
}

export function createRunKeys({ store, keyring, logger, clock = () => new Date() }: RunKeysOptions): OpenRunKeys {
  return ({ userId }) => {
    const mask = new SecretMask();
    const failure = new AbortController();
    const loaded = new Map<RunKeyName, Promise<Loaded | undefined>>();
    /** As chaves pedidas para chamar um modelo, com o nome do provedor: o erro delas e outro. */
    const modelProviders = new Map<RunKeyName, string>();
    let unmaskLogs: (() => void) | undefined;
    let disposed = false;

    /** O erro que derruba a execucao mesmo que quem o recebeu o engula (uma ferramenta o devolve ao modelo). */
    const fatal = <E extends RunFailedError>(error: E): E => {
      failure.abort(error);
      return error;
    };
    const refusalOf = (service: RunKeyName): VaultKeyRefusedError => new VaultKeyRefusedError(service, modelProviders.get(service));
    const nameOf = (service: RunKeyName): string => SERVICE_NAMES[service] ?? modelProviders.get(service) ?? service;

    const unreadable = (service: RunKeyName): RunFailedError =>
      new RunFailedError(`Não consegui abrir a sua chave do ${nameOf(service)} no Vault. Avise quem administra o app.`, false);

    const load = async (service: RunKeyName): Promise<Loaded | undefined> => {
      const row = await store.findUsable(userId, service);
      if (!row) {
        const rejected = (await store.list(userId)).some((key) => key.name === service && key.slot === "current" && key.status === "rejected");
        if (rejected) throw refusalOf(service);
        return undefined;
      }
      if (row.userId !== userId || !keyring) throw unreadable(service);
      let value: string;
      try {
        value = openSecret(keyring, { userId: row.userId, name: row.name }, row);
      } catch (error) {
        logger.error(`vault: a chave ${service} nao abriu (${error instanceof VaultError ? error.code : "unexpected"}, versao ${row.keyVersion} do par)`);
        if (error instanceof VaultUnknownVersionError) throw fatal(new VaultKeyVersionUnavailableError(service, row.keyVersion, nameOf(service)));
        throw unreadable(service);
      }
      // A execucao pode ter acabado enquanto o banco respondia: entao a chave nao fica em lugar nenhum.
      if (disposed) throw unreadable(service);
      mask.add(value);
      unmaskLogs ??= maskLogs(mask);
      return { value, id: row.id };
    };

    return {
      userId,
      mask,
      signal: failure.signal,
      hide(value) {
        if (disposed) return;
        mask.add(value);
        unmaskLogs ??= maskLogs(mask);
      },
      async get(service, options) {
        if (options?.modelProvider !== undefined) modelProviders.set(service, options.modelProvider);
        if (disposed) throw unreadable(service);
        failure.signal.throwIfAborted();
        let pending = loaded.get(service);
        if (!pending) {
          pending = load(service);
          loaded.set(service, pending);
        }
        try {
          return (await pending)?.value;
        } catch (error) {
          if (error instanceof VaultKeyRefusedError && !options?.tolerateRefusal) fatal(error);
          throw error;
        }
      },
      async refused(service, options) {
        const used = await loaded.get(service);
        if (!used) return undefined;
        await store.refuseCurrent(used.id, clock());
        const error = refusalOf(service);
        return options?.tolerateRefusal ? error : fatal(error);
      },
      noCredit: (service) => fatal(new ModelNoCreditError(service, nameOf(service))),
      lost: fatal,
      dispose() {
        disposed = true;
        loaded.clear();
        unmaskLogs?.();
        unmaskLogs = undefined;
        mask.clear();
      },
    };
  };
}

/**
 * A capability com cada tool mascarada: o que o modelo pede (o que a tool grava em arquivo ou entidade), o que ela devolve e o
 * erro que ela lanca. Os campos um a um, como na conferencia de conteudo: `dispose` pode estar no prototipo.
 */
export function maskCapability(capability: AgentCapability, mask: SecretMask): AgentCapability {
  if (!capability.tools?.length) return capability;
  const tools = capability.tools.map(
    (tool): AnyAgentTool => ({
      ...tool,
      execute: async (toolCallId, params, signal, onUpdate) => {
        try {
          const result = await tool.execute(toolCallId, mask.deep(params), signal, onUpdate && ((partial) => onUpdate(mask.deep(partial))));
          return mask.deep(result);
        } catch (error) {
          throw mask.error(error);
        }
      },
    }),
  );
  const { writeTools, writesTo } = capability as CapabilityWithWrites;
  return {
    name: capability.name,
    tools,
    ...(capability.instruction !== undefined ? { instruction: capability.instruction } : {}),
    ...(capability.dispose ? { dispose: () => capability.dispose?.() } : {}),
    ...(writeTools ? { writeTools } : {}),
    ...(writesTo !== undefined ? { writesTo } : {}),
  };
}

/** O que o laco de um agente recebe quando a execucao tem uma porta de chaves: ferramentas, log e transcricao mascarados. */
export function withRunKeys(setup: AgentRunSetup, keys: RunKeys): AgentRunSetup {
  return { ...setup, capabilities: setup.capabilities?.map((capability) => maskCapability(capability, keys.mask)), redact: keys.mask };
}

/**
 * Roda o trabalho de uma execucao com a porta dela: o que volta e o erro que sobe saem mascarados (o `AgentWorker` os grava e os
 * registra depois), o erro da porta que alguem engoliu (recusa, versao do par) ainda falha a execucao e a porta e sempre fechada.
 */
export async function usingRunKeys<T>(keys: RunKeys, work: () => Promise<T>): Promise<T> {
  try {
    const result = await work();
    keys.signal.throwIfAborted();
    return keys.mask.deep(result);
  } catch (error) {
    throw keys.mask.error(error);
  } finally {
    keys.dispose();
  }
}

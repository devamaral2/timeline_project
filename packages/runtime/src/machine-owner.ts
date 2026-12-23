/**
 * O dono da maquina (ADR 0037): quem e a pessoa a quem esta maquina serve. Nao e um id combinado a mao: a maquina guarda a chave
 * de acesso (`bak_`, ADR 0060) do dono dela em `BRAID_OWNER_ACCESS_KEY`, e o dono e o usuario que o auth devolve para essa chave, a
 * cada consulta (a resposta fica guardada por pouco tempo). Sem chave, ou com a chave recusada (revogada, vencida, conta suspensa),
 * ou com o auth fora do ar, nao ha dono: o Claude Code local e o box local ficam desligados (falha fechada).
 *
 * A chave e segredo: so sai daqui no corpo do pedido a porta interna do auth, nunca em URL, log, erro nem resposta.
 */

/** A pergunta da porta interna do auth (nunca da publica): "de quem e esta chave?". A chave viaja no corpo, nunca na URL. */
export const ACCESS_KEY_OWNER_PATH = "/internal/access-keys/owner";

/** A variavel do `.env.local` (nunca do 1Password nem de um manifesto) em que a maquina guarda a chave de acesso do dono. */
export const MACHINE_OWNER_KEY_VARIABLE = "BRAID_OWNER_ACCESS_KEY";

/** O prefixo da chave de acesso (ADR 0060), o mesmo de `@repo/contracts/access-key`. Outra credencial colada ali nao serve. */
const ACCESS_KEY_PREFIX = "bak_";

/** Quanto a resposta fica guardada: a que vale, a recusa definitiva e a falha passageira (rede, 5xx, 429). */
const VALID_TTL_MS = 30_000;
const REFUSED_TTL_MS = 5_000;
const TRANSIENT_TTL_MS = 2_000;
/** O teto da conversa com o auth: demorar mais que isto e nao ter dono. */
const TIMEOUT_MS = 3_000;

export interface MachineOwner {
  /** O usuario dono desta maquina, ou `undefined`. Nunca lanca. `fresh` ignora o que estiver guardado. */
  resolve(options?: { fresh?: boolean }): Promise<string | undefined>;
}

export interface MachineOwnerOptions {
  /** A chave de acesso do dono (`BRAID_OWNER_ACCESS_KEY`). */
  key?: string | undefined;
  /** A porta interna do auth (`AUTH_INTERNAL_URL`). */
  authInternalUrl?: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}

/** A chave guardada na maquina: sem espaco, e so se for uma chave de acesso. */
export function machineOwnerKeyFrom(source: Record<string, string | undefined> = process.env): string | undefined {
  const key = source[MACHINE_OWNER_KEY_VARIABLE]?.trim();
  return key?.startsWith(ACCESS_KEY_PREFIX) ? key : undefined;
}

/** O dono pelo ambiente do processo: a chave e o endereco interno do auth. */
export function machineOwnerFrom(source: Record<string, string | undefined> = process.env, options: Pick<MachineOwnerOptions, "fetch" | "now"> = {}): MachineOwner {
  return createMachineOwner({ key: machineOwnerKeyFrom(source), authInternalUrl: source.AUTH_INTERNAL_URL, ...options });
}

interface Answer {
  owner: string | undefined;
  until: number;
}

/** Sem as barras do fim, e sem expressao regular: uma repeticao ancorada no fim anda em tempo quadratico. */
function withoutTrailingSlashes(url: string | undefined): string | undefined {
  let end = url?.length ?? 0;
  while (url?.[end - 1] === "/") end -= 1;
  return url?.slice(0, end);
}

export function createMachineOwner(options: MachineOwnerOptions): MachineOwner {
  const key = options.key?.trim();
  const base = withoutTrailingSlashes(options.authInternalUrl?.trim());
  // A `fetch` do momento da chamada, nao a da criacao: quem a troca (um teste) vale tambem para o dono compartilhado.
  const call: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? Date.now;
  let answer: Answer | undefined;
  let pending: Promise<Answer> | undefined;

  const ask = async (): Promise<Answer> => {
    const settle = (owner: string | undefined, ttl: number): Answer => ({ owner, until: now() + ttl });
    try {
      const response = await call(`${base}${ACCESS_KEY_OWNER_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key }),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 200) {
        const body: unknown = await response.json();
        const userId = typeof body === "object" && body !== null && "userId" in body ? body.userId : undefined;
        return typeof userId === "string" && userId !== "" ? settle(userId, VALID_TTL_MS) : settle(undefined, TRANSIENT_TTL_MS);
      }
      // 400/401/403: o auth entendeu a pergunta e a chave nao vale. O resto (429, 5xx) e passageiro.
      return settle(undefined, response.status >= 400 && response.status < 500 && response.status !== 429 ? REFUSED_TTL_MS : TRANSIENT_TTL_MS);
    } catch {
      // Nada do erro sobe: ele pode ter a chave, e a resposta de quem chama e a mesma, "sem dono".
      return settle(undefined, TRANSIENT_TTL_MS);
    }
  };

  return {
    async resolve({ fresh = false } = {}) {
      if (!key || !base) return undefined;
      if (!fresh && answer && answer.until > now()) return answer.owner;
      pending ??= ask().finally(() => {
        pending = undefined;
      });
      answer = await pending;
      return answer.owner;
    },
  };
}

const shared = new Map<string, MachineOwner>();

/**
 * O dono desta maquina, um por par chave-e-endereco: a API e o worker o consultam a cada pedido, e e aqui que a resposta fica
 * guardada por pouco tempo. Sem chave ou sem endereco nao ha dono (e nada a guardar).
 */
export function sharedMachineOwner(source: Record<string, string | undefined> = process.env): MachineOwner {
  const key = machineOwnerKeyFrom(source);
  const url = source.AUTH_INTERNAL_URL?.trim();
  if (!key || !url) return createMachineOwner({});
  const id = `${key}\0${url}`;
  let owner = shared.get(id);
  if (!owner) {
    owner = createMachineOwner({ key, authInternalUrl: url });
    shared.set(id, owner);
  }
  return owner;
}

export interface WaitForMachineOwnerOptions {
  /** Quantas vezes perguntar antes de desistir. */
  attempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Para quem sobe junto do auth (o box local, sob o turbo): pergunta de novo, sem olhar o que esta guardado, ate o auth responder
 * ou o prazo acabar. No fim sem resposta, nao ha dono: quem chamou fica desligado.
 */
export async function waitForMachineOwner(owner: MachineOwner, options: WaitForMachineOwnerOptions = {}): Promise<string | undefined> {
  const { attempts = 30, delayMs = 1_000, sleep = (ms) => new Promise<void>((done) => setTimeout(done, ms)) } = options;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const found = await owner.resolve({ fresh: true });
    if (found) return found;
    if (attempt < attempts) await sleep(delayMs);
  }
  return undefined;
}

import { BOX_REQUEST_HEADER, type BoxOperation } from "@repo/runtime/auth-box-request";

/** Ligado ou dormindo, como o lugar onde o computador roda o ve. */
export type ComputerPower = "on" | "off";

/**
 * O que o auth pede ao apps/box-controller, que implementa o contrato do lugar onde o computador roda (ADR 0064). Tudo idempotente.
 * O endereco do computador vem na resposta: o auth o guarda e nunca o calcula.
 */
export interface BoxController {
  /** Cria ou atualiza sem mudar se esta ligado ou dormindo; um computador novo nasce dormindo. */
  ensure(userId: string): Promise<{ address: string; power: ComputerPower }>;
  /** So responde quando o computador atende. */
  wake(userId: string): Promise<{ address: string }>;
  /** Desliga; o disco fica. */
  pause(userId: string): Promise<void>;
  /** Apaga o computador e o volume. */
  delete(userId: string): Promise<void>;
  /** A revisao da configuracao dos computadores: muda quando o controlador sobe com outra imagem ou outro limite. */
  revision(): Promise<string>;
}

export interface HttpBoxControllerOptions {
  /** `BOX_CONTROLLER_URL`, sem o caminho. */
  url: URL;
  /** `BOX_CONTROLLER_TOKEN`: a credencial anterior, enviada junto ate ela sair (ADR 0061). */
  token: string;
  /** Assina o pedido: a pessoa e a operacao, por pouco tempo. Vai em `x-braid-box-request`, um por chamada. */
  sign(userId: string, operation: BoxOperation): Promise<string>;
  fetch?: typeof fetch;
}

type Operation = Exclude<BoxOperation, "address">;

/** Acordar e apagar esperam o cluster: o prazo daqui e maior que o do controlador (120 s e 60 s). */
const TIMEOUT_MS: Record<Operation, number> = { ensure: 15_000, wake: 150_000, pause: 15_000, delete: 90_000 };

/**
 * O cliente HTTP do controlador: `POST /v1/boxes/<operacao> {userId}` com o pedido assinado pelo auth; o que nao e 2xx e erro. O
 * Bearer anterior vai junto, para um controlador que ainda nao confere a assinatura continuar atendendo durante a troca.
 */
export class HttpBoxControllerClient implements BoxController {
  constructor(private readonly options: HttpBoxControllerOptions) {}

  async ensure(userId: string): Promise<{ address: string; power: ComputerPower }> {
    const body = await this.post("ensure", userId);
    if (body.power !== "on" && body.power !== "off") throw new Error("box-controller answered without the power state");
    return { address: addressOf(body), power: body.power };
  }

  async wake(userId: string): Promise<{ address: string }> {
    return { address: addressOf(await this.post("wake", userId)) };
  }

  async pause(userId: string): Promise<void> {
    await this.post("pause", userId);
  }

  async delete(userId: string): Promise<void> {
    await this.post("delete", userId);
  }

  async revision(): Promise<string> {
    const response = await (this.options.fetch ?? fetch)(new URL("/health", this.options.url), { signal: AbortSignal.timeout(TIMEOUT_MS.ensure) });
    if (!response.ok) throw new Error(`box-controller answered ${response.status}`);
    const body = (await response.json()) as { revision?: unknown } | null;
    if (typeof body?.revision !== "string") throw new Error("box-controller answered without the revision");
    return body.revision;
  }

  private async post(operation: Operation, userId: string): Promise<{ address?: unknown; power?: unknown }> {
    const doFetch = this.options.fetch ?? fetch;
    const response = await doFetch(new URL(`/v1/boxes/${operation}`, this.options.url), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.options.token}`,
        [BOX_REQUEST_HEADER]: await this.options.sign(userId, operation),
      },
      body: JSON.stringify({ userId }),
      signal: AbortSignal.timeout(TIMEOUT_MS[operation]),
    });
    if (!response.ok) throw new Error(`box-controller answered ${response.status}`);
    return ((await response.json()) ?? {}) as { address?: unknown; power?: unknown };
  }
}

function addressOf(body: { address?: unknown }): string {
  if (typeof body.address !== "string" || !body.address) throw new Error("box-controller answered without the address");
  return body.address;
}

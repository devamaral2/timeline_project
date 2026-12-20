import type { BoxState } from "./user-box-requests.repository";

/** O que o auth pede ao apps/box-controller (ADR 0057): que o usuario tenha o box dele, no ar ou pausado. Idempotente. */
export interface BoxController {
  requestBox(userId: string, state: BoxState): Promise<void>;
}

export interface HttpBoxControllerOptions {
  /** `BOX_CONTROLLER_URL`, sem o caminho. */
  url: URL;
  /** `BOX_CONTROLLER_TOKEN`: o mesmo que o controlador confere. */
  token: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** O cliente HTTP do controlador: `POST /v1/boxes {userId, state}` com o Bearer; qualquer resposta que nao e 2xx e erro. */
export class HttpBoxControllerClient implements BoxController {
  constructor(private readonly options: HttpBoxControllerOptions) {}

  async requestBox(userId: string, state: BoxState): Promise<void> {
    const doFetch = this.options.fetch ?? fetch;
    const response = await doFetch(new URL("/v1/boxes", this.options.url), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.options.token}` },
      body: JSON.stringify({ userId, state }),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
    });
    if (!response.ok) throw new Error(`box-controller answered ${response.status}`);
  }
}

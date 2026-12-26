/**
 * A espera pela pessoa vista do worker (ADR 0065, #438): enquanto ela controla a tela, o box segura a chamada `browser_*` ou
 * `desktop_*`. O worker pergunta por isso enquanto a chamada esta no ar, nao conta essa espera em prazo nenhum e avisa a
 * conversa quando ela comeca e quando acaba.
 */

export const SCREEN_WAIT_POLL_MS = 1000;

export interface ScreenWait {
  /** Alguma chamada da execucao espera a pessoa devolver a tela. */
  readonly waiting: boolean;
  /** Quanto ja se esperou pela pessoa, no total: a diferenca entre duas leituras e o que nao conta num prazo. */
  waitedMs(): number;
  /** Roda uma chamada de ferramenta da tela, perguntando ao box enquanto ela nao responde. */
  during<T>(call: () => Promise<T>, signal: AbortSignal | undefined): Promise<T>;
}

export interface ScreenWaitOptions {
  /** `GET /v1/runs/self/screen`; `false` quando o box nao responde. */
  ask(): Promise<boolean>;
  /** Chamado a cada mudanca, em ordem; uma falha aqui nao derruba a chamada. */
  onChange?: ((waiting: boolean) => Promise<void>) | undefined;
  pollMs?: number | undefined;
}

export function createScreenWait({ ask, onChange, pollMs = SCREEN_WAIT_POLL_MS }: ScreenWaitOptions): ScreenWait {
  let calls = 0;
  let waiting = false;
  let waited = 0;
  let polledAt = 0;
  let timer: NodeJS.Timeout | undefined;
  let reported: Promise<void> = Promise.resolve();

  const set = (next: boolean) => {
    if (next === waiting) return;
    waiting = next;
    reported = reported.then(() => onChange?.(next)).catch(() => undefined);
  };

  const schedule = () => {
    timer = setTimeout(async () => {
      timer = undefined;
      const answer = await ask().catch(() => false);
      // Sem chamada no ar a resposta chegou tarde: quem acabou ja fechou a espera.
      if (calls === 0 || timer) return;
      const now = Date.now();
      if (answer) waited += now - polledAt;
      polledAt = now;
      set(answer);
      schedule();
    }, pollMs);
  };

  return {
    get waiting() {
      return waiting;
    },
    waitedMs: () => waited,
    async during(call, signal) {
      calls += 1;
      if (calls === 1) {
        polledAt = Date.now();
        schedule();
      }
      try {
        return await call();
      } finally {
        calls -= 1;
        if (calls === 0) {
          clearTimeout(timer);
          timer = undefined;
          // Cancelada ou desligando, a execucao nao "voltou a andar": o fim dela encerra a espera para quem olha.
          if (!signal?.aborted) set(false);
          else waiting = false;
          await reported;
        }
      }
    },
  };
}

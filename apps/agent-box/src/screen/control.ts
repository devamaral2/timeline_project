import { randomBytes } from "node:crypto";

/**
 * Quem controla a tela (ADR 0065): o agente, por padrao, ou uma unica conexao da pessoa. Enquanto ha um pedido ou um controle de
 * pe, as ferramentas da tela esperam. A acao do agente que esta no meio termina antes de o controle passar, e devolver (ou fechar a
 * pagina e passar o tempo de tolerancia) o solta. Nada daqui vai para log.
 */

/** O que o box diz a uma conexao sobre o controle (o mesmo formato de `@repo/contracts/computer-screen`). */
export type ScreenControlState =
  | { state: "viewing"; reason?: "released" | "taken" | "expired" }
  | { state: "waiting" }
  | { state: "controlling"; token: string };

/** Uma conexao que olha a tela. */
export interface ControlViewer {
  notify(state: ScreenControlState): void;
  /** Solta no x11vnc as teclas e os botoes que a conexao deixou apertados. */
  releaseInput(): void;
}

export interface ScreenControlOptions {
  /** `AGENT_BOX_CONTROL_GRACE_MS`: quanto o controle espera a pagina fechada voltar antes de ir para o agente. */
  graceMs: number;
  /** Antes de o controle passar, ja sem acao do agente no meio: fecha o que o agente tem preso a tela. */
  onGrant?: () => Promise<void>;
  /** Ao devolver, antes de o agente voltar: as leituras que ele tem da tela ficaram velhas. */
  onHandback?: () => Promise<void>;
}

interface Claim {
  /** Ausente enquanto a conexao caida espera a tolerancia. */
  viewer?: ControlViewer;
  /** O passe de quem pediu: e com ele que a mesma pagina retoma o controle ao reconectar. */
  token: string;
  granted: boolean;
  timer?: NodeJS.Timeout;
}

export class ScreenControl {
  private claim: Claim | undefined;
  private granting = false;
  /** A devolucao em curso: o agente so volta quando ela acaba. */
  private handingBack = false;
  private inFlight = 0;
  private handbacks = 0;
  private closed = false;
  private readonly changed = new Set<() => void>();

  constructor(private readonly options: ScreenControlOptions) {}

  /** Quantas vezes a pessoa ja devolveu a tela: uma leitura feita antes da ultima ficou velha. */
  get epoch(): number {
    return this.handbacks;
  }

  /** As ferramentas do agente estao esperando? */
  get held(): boolean {
    return this.claim !== undefined || this.handingBack;
  }

  /** Espera a vez do agente e a marca como em curso; rejeita se o sinal abortar na espera. Termina com `leaveAgent`. */
  async enterAgent(signal?: AbortSignal): Promise<void> {
    while (this.held) {
      signal?.throwIfAborted();
      await new Promise<void>((resolve) => {
        const wake = () => {
          this.changed.delete(wake);
          signal?.removeEventListener("abort", wake);
          resolve();
        };
        this.changed.add(wake);
        signal?.addEventListener("abort", wake, { once: true });
      });
    }
    signal?.throwIfAborted();
    this.inFlight += 1;
  }

  leaveAgent(): void {
    this.inFlight -= 1;
    void this.grant();
  }

  /** So a conexao que assumiu (e ja recebeu o controle) manda teclado e mouse. */
  canInput(viewer: ControlViewer): boolean {
    return this.claim?.viewer === viewer && this.claim.granted;
  }

  take(viewer: ControlViewer): void {
    if (this.closed) return;
    const current = this.claim;
    if (current?.viewer === viewer) {
      this.report(current);
      return;
    }
    this.evict(current, "taken");
    this.claim = { viewer, token: randomBytes(24).toString("base64url"), granted: current?.granted ?? false };
    this.report(this.claim);
    void this.grant();
  }

  /** A pagina reconectou e apresenta o passe: retoma o controle, a menos que outra aba o tenha tomado ou o tempo tenha vencido. */
  resume(viewer: ControlViewer, token: string): void {
    const current = this.claim;
    if (!current || current.token !== token) {
      viewer.notify({ state: "viewing", reason: current ? "taken" : "expired" });
      return;
    }
    if (current.viewer && current.viewer !== viewer) this.evict(current, "taken");
    clearTimeout(current.timer);
    current.viewer = viewer;
    this.report(current);
  }

  release(viewer: ControlViewer): void {
    const current = this.claim;
    if (current?.viewer !== viewer) {
      viewer.notify({ state: "viewing" });
      return;
    }
    viewer.releaseInput();
    viewer.notify({ state: "viewing", reason: "released" });
    void this.end(current);
  }

  /** A conexao caiu ou foi fechada: o controle espera um pouco por ela antes de voltar ao agente. */
  disconnected(viewer: ControlViewer): void {
    const current = this.claim;
    if (current?.viewer !== viewer) return;
    current.viewer = undefined;
    current.timer = setTimeout(() => void this.end(current), this.options.graceMs);
    current.timer.unref?.();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.claim?.timer);
  }

  /** Quem tinha o controle deixa de ter: solta as teclas dele e avisa. */
  private evict(claim: Claim | undefined, reason: "taken"): void {
    clearTimeout(claim?.timer);
    claim?.viewer?.releaseInput();
    claim?.viewer?.notify({ state: "viewing", reason });
  }

  private report(claim: Claim): void {
    claim.viewer?.notify(claim.granted ? { state: "controlling", token: claim.token } : { state: "waiting" });
  }

  /** Passa o controle a quem pediu quando o agente nao tem nada no meio. */
  private async grant(): Promise<void> {
    if (this.granting || !this.claim || this.claim.granted || this.inFlight > 0) return;
    this.granting = true;
    try {
      await this.options.onGrant?.();
    } catch {
      // Um processo do agente que ja saiu nao impede a pessoa de assumir.
    } finally {
      this.granting = false;
    }
    const claim = this.claim;
    if (!claim || claim.granted || this.inFlight > 0) return;
    claim.granted = true;
    this.report(claim);
  }

  private async end(claim: Claim): Promise<void> {
    clearTimeout(claim.timer);
    if (this.claim !== claim) return;
    this.claim = undefined;
    // So quem chegou a controlar pode ter mudado a tela.
    if (claim.granted) {
      this.handbacks += 1;
      this.handingBack = true;
      try {
        await this.options.onHandback?.();
      } catch {
        // As leituras velhas ja estao recusadas pela volta contada: o agente nao fica preso.
      } finally {
        this.handingBack = false;
      }
    }
    for (const wake of [...this.changed]) wake();
  }
}

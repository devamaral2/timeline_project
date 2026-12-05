import { DEPLOY_SWEEP_INTERVAL_MS, type SweepDeployRunsUseCase } from "../../api-core/deploy/deploy-lifecycle";
import type { LogSink } from "../../common/logger";

/**
 * O relogio da varredura do ciclo de vida do deploy (ADR 0031): varre a cada `DEPLOY_SWEEP_INTERVAL_MS`, a primeira um
 * intervalo depois de subir, e nao na hora: com a API fora do ar por mais que o prazo de silencio, uma execucao viva
 * ainda nao teve tempo de reenviar o relato, e varrer ao subir a interromperia. Uma varredura por vez; uma que falha so e avisada,
 * porque a seguinte repete o trabalho. O `stop` espera a varredura em curso, para o banco nao fechar no meio dela.
 */
export class DeploySweeper {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | undefined;

  constructor(
    private readonly sweep: Pick<SweepDeployRunsUseCase, "execute">,
    private readonly logger: LogSink,
    private readonly intervalMs: number = DEPLOY_SWEEP_INTERVAL_MS,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  private tick(): Promise<void> {
    this.running ??= this.sweep.execute().then(
      () => undefined,
      (error: unknown) => this.logger.warn(`Deploy lifecycle sweep failed: ${error instanceof Error ? error.message : String(error)}`),
    ).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }
}

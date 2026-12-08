import type { LogSink } from "../common/logger";

/**
 * O relogio de uma varredura do ciclo de vida (deploy, ADR 0031; chat local, ADR 0032; tarefa agendada, ADR 0035): varre
 * a cada `intervalMs`, a primeira um intervalo depois de subir, e nao na hora: com a API fora do ar por mais que o prazo
 * de silencio, quem relata ainda nao teve tempo de reenviar, e varrer ao subir interromperia o que esta vivo. Quem nao
 * depende de um relato, como o horario que venceu com a API desligada, pede `onStart`. Uma varredura por vez; uma que
 * falha so e avisada, porque a seguinte repete o trabalho. O `stop` espera a varredura em curso, para o banco nao fechar
 * no meio dela.
 */
export class LifecycleSweeper {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | undefined;

  constructor(
    private readonly sweep: { execute(): Promise<unknown> },
    private readonly logger: LogSink,
    private readonly intervalMs: number,
    private readonly label: string,
    private readonly options: { onStart?: boolean } = {},
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
    if (this.options.onStart) void this.tick();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  private tick(): Promise<void> {
    this.running ??= this.sweep.execute().then(
      () => undefined,
      (error: unknown) => this.logger.warn(`${this.label} lifecycle sweep failed: ${error instanceof Error ? error.message : String(error)}`),
    ).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }
}

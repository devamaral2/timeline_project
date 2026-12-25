/**
 * Quem espera ordens agora, na memoria do processo (ADR 0093): um app por computador, um long poll de cada vez. O poll novo
 * substitui o antigo (o antigo acaba na hora), e uma ordem nova acorda o poll sem esperar o intervalo de leitura do banco.
 * Nao guarda ordem nenhuma: a fila e a tabela `machine_orders`; se o processo reinicia, o app volta a chamar e le o que ficou.
 */
export class MachineOrderWaiters {
  private readonly open = new Map<string, Waiter>();

  /** Registra o poll da pessoa naquele computador e encerra o anterior, se havia. O que vier depois de aqui e acordado. */
  register(userId: string, machineId: string): Waiter {
    const key = keyOf(userId, machineId);
    this.open.get(key)?.supersede();
    const waiter = new Waiter(() => {
      if (this.open.get(key) === waiter) this.open.delete(key);
    });
    this.open.set(key, waiter);
    return waiter;
  }

  /** Uma ordem nova (ou de parar) para o computador: acorda quem espera, se alguem espera. */
  wake(userId: string, machineId: string): void {
    this.open.get(keyOf(userId, machineId))?.wake();
  }

  /** Quantos computadores tem um poll aberto (so para teste e diagnostico). */
  get size(): number {
    return this.open.size;
  }
}

const keyOf = (userId: string, machineId: string): string => `${userId}\u0000${machineId}`;

export class Waiter {
  private woken = false;
  private superseded = false;
  private resolve: (() => void) | undefined;

  constructor(private readonly onClose: () => void) {}

  get isSuperseded(): boolean {
    return this.superseded;
  }

  wake(): void {
    this.woken = true;
    this.resolve?.();
  }

  supersede(): void {
    this.superseded = true;
    this.resolve?.();
  }

  /**
   * Espera ate `ms`, ate acordarem, ate substituirem este poll ou ate o `signal` abortar. Uma ordem que chegou antes de a espera
   * comecar (depois da ultima leitura) nao se perde: `woken` fica marcado e a espera acaba na hora.
   */
  async sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (this.woken || this.superseded || signal.aborted) {
      this.woken = false;
      return;
    }
    await new Promise<void>((done) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        this.resolve = undefined;
        done();
      };
      const timer = setTimeout(finish, ms);
      signal.addEventListener("abort", finish, { once: true });
      this.resolve = finish;
    });
    this.woken = false;
  }

  close(): void {
    this.onClose();
  }
}

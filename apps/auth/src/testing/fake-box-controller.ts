import type { BoxController, ComputerPower } from "../features/user-box/box-controller.client";

type Operation = "ensure" | "wake" | "pause" | "delete";

/**
 * O apps/box-controller de mentira, com o contrato do lugar onde o computador roda (ADR 0064): os computadores moram num mapa,
 * uma operacao pode falhar para uma pessoa e um acordar pode ficar sem resposta.
 */
export class FakeBoxController implements BoxController {
  readonly computers = new Map<string, { disk: string; on: boolean }>();
  /** Tudo o que foi pedido, `operacao:pessoa`, em ordem. */
  readonly asked: string[] = [];
  /** O maior numero de computadores ligados ao mesmo tempo que ja houve. */
  peak = 0;
  /** `operacao:pessoa` (ou `operacao:*`) que falha. */
  readonly failing = new Set<string>();
  private readonly held = new Map<string, Promise<void>>();
  private disks = 0;
  /** A revisao da configuracao dos computadores; muda quando o controlador sobe com outra imagem. */
  currentRevision = "rev-1";

  async revision(): Promise<string> {
    if (this.failing.has("revision:*")) throw new Error("box-controller answered 502");
    return this.currentRevision;
  }

  get on(): string[] {
    return [...this.computers].filter(([, computer]) => computer.on).map(([userId]) => userId).sort();
  }

  /** O computador desta pessoa nao atende ate chamar o que volta daqui. */
  holdStart(userId: string): () => void {
    let release = () => {};
    this.held.set(userId, new Promise<void>((resolve) => (release = resolve)));
    return () => {
      this.held.delete(userId);
      release();
    };
  }

  private call(operation: Operation, userId: string): void {
    this.asked.push(`${operation}:${userId}`);
    if (this.failing.has(`${operation}:${userId}`) || this.failing.has(`${operation}:*`)) throw new Error("box-controller answered 502");
  }

  private create(userId: string) {
    const computer = this.computers.get(userId) ?? { disk: `disk-${++this.disks}`, on: false };
    this.computers.set(userId, computer);
    return computer;
  }

  async ensure(userId: string): Promise<{ address: string; power: ComputerPower }> {
    this.call("ensure", userId);
    return { address: `http://box-of-${userId}`, power: this.create(userId).on ? "on" : "off" };
  }

  async wake(userId: string): Promise<{ address: string }> {
    this.asked.push(`wake:${userId}`);
    // O computador liga antes de atender: uma falha pode deixa-lo ligado, e quem acordou tem de pausar.
    this.create(userId).on = true;
    this.peak = Math.max(this.peak, this.on.length);
    await this.held.get(userId);
    if (this.failing.has(`wake:${userId}`) || this.failing.has("wake:*")) throw new Error("box-controller answered 502");
    return { address: `http://box-of-${userId}` };
  }

  async pause(userId: string): Promise<void> {
    this.call("pause", userId);
    const computer = this.computers.get(userId);
    if (computer) computer.on = false;
  }

  async delete(userId: string): Promise<void> {
    this.call("delete", userId);
    this.computers.delete(userId);
  }
}

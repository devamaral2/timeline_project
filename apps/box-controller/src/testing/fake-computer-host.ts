import type { ComputerHost, ComputerPower } from "../computer-host";

interface FakeComputer {
  disk: string;
  on: boolean;
}

/** A implementacao de mentira do contrato (ADR 0064): os computadores moram num mapa. */
export class FakeComputerHost implements ComputerHost {
  readonly computers = new Map<string, FakeComputer>();
  /** Com o lugar quebrado, toda operacao falha sem mudar nada. */
  broken = false;
  private readonly starting = new Map<string, Promise<void>>();
  private disks = 0;

  /** O computador desta pessoa demora a atender: `wake` so termina depois de chamar o que volta daqui. */
  holdStart(userId: string): () => void {
    let release = () => {};
    this.starting.set(userId, new Promise<void>((resolve) => (release = resolve)));
    return () => {
      this.starting.delete(userId);
      release();
    };
  }

  private check(): void {
    if (this.broken) throw new Error("the place is broken");
  }

  private create(userId: string): FakeComputer {
    const computer = this.computers.get(userId) ?? { disk: `disk-${++this.disks}`, on: false };
    this.computers.set(userId, computer);
    return computer;
  }

  private addressOf(userId: string): string {
    return `http://fake/${encodeURIComponent(userId)}`;
  }

  async ensure(userId: string): Promise<{ address: string; power: ComputerPower }> {
    this.check();
    const computer = this.create(userId);
    return { address: this.addressOf(userId), power: computer.on ? "on" : "off" };
  }

  async wake(userId: string): Promise<{ address: string }> {
    this.check();
    this.create(userId).on = true;
    await this.starting.get(userId);
    return { address: this.addressOf(userId) };
  }

  async pause(userId: string): Promise<void> {
    this.check();
    const computer = this.computers.get(userId);
    if (computer) computer.on = false;
  }

  async delete(userId: string): Promise<void> {
    this.check();
    this.computers.delete(userId);
  }

  async address(userId: string): Promise<string | undefined> {
    this.check();
    return this.computers.has(userId) ? this.addressOf(userId) : undefined;
  }
}

import { vi } from "vitest";

/**
 * O `EventSource` do navegador, em memória: guarda os endereços abertos e deixa o teste empurrar quadros, queda e fim.
 * `FakeEventSource.install()` o põe no `globalThis`; `uninstall()` devolve o original.
 */
export class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  close = vi.fn(() => {
    this.readyState = 2;
  });

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  static get last(): FakeEventSource | undefined {
    return FakeEventSource.instances.at(-1);
  }

  static install(): void {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  }

  static uninstall(): void {
    vi.unstubAllGlobals();
  }

  /** A conexão abriu. */
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  /** Um quadro com a atualização no `data`, como o servidor o escreve. */
  push(update: { seq: number; type: string; data?: unknown }): void {
    this.onmessage?.({ data: JSON.stringify({ at: "2026-12-11T12:00:00.000Z", data: {}, ...update }) });
  }

  /** A conexão caiu e o navegador vai tentar de novo sozinho. */
  drop(): void {
    this.readyState = 0;
    this.onerror?.({});
  }

  /** O navegador desistiu (204, 401 ou rede): o estado vira FECHADO. */
  fail(): void {
    this.readyState = 2;
    this.onerror?.({});
  }
}

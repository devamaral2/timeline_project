import { vi } from "vitest";

/**
 * O `EventSource` do navegador, em memória: guarda os endereços abertos e deixa o teste empurrar quadros, queda e fim.
 * `FakeStream.install()` o põe no `globalThis`; `uninstall()` devolve o original.
 */
export class FakeStream {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeStream[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;
  readyState = 0;
  onopen: ((signal: unknown) => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  onerror: ((signal: unknown) => void) | null = null;
  close = vi.fn(() => {
    this.readyState = 2;
  });

  constructor(readonly url: string) {
    FakeStream.instances.push(this);
  }

  static get last(): FakeStream | undefined {
    return FakeStream.instances.at(-1);
  }

  static install(): void {
    FakeStream.instances = [];
    vi.stubGlobal("EventSource", FakeStream);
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

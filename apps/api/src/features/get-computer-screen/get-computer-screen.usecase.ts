import type { ComputerScreenState } from "@repo/contracts/computer-screen";
import type { ScreenBoxDirectory } from "../../api-core/computer/computer-screen-box";

/** Quanto o box tem para responder como a tela esta. */
const TIMEOUT_MS = 3000;

/** Como esta a tela do computador de quem pergunta: o box responde, so com a credencial da tela que o auth assinou para ele. */
export class GetComputerScreenUseCase {
  constructor(
    private readonly boxes: ScreenBoxDirectory,
    private readonly doFetch: typeof fetch = fetch,
  ) {}

  async execute(userId: string, credential: string | undefined): Promise<ComputerScreenState> {
    const url = this.boxes.resolve(userId);
    if (!url) return { state: "unavailable", reason: "not_configured" };
    const state = credential ? await this.ask(url, credential) : undefined;
    if (state) return { state };
    // O box local nao tem tela (e o de outra pessoa a recusa): dizer isso, e nao que ele esta fora do ar.
    return { state: "unavailable", reason: this.boxes.local ? "local_mode" : "unreachable" };
  }

  private async ask(url: string, credential: string): Promise<"ready" | "starting" | undefined> {
    try {
      const response = await this.doFetch(new URL("/v1/screen", url), { headers: { authorization: `Bearer ${credential}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) return undefined;
      const { screen } = (await response.json()) as { screen?: unknown };
      return screen === "ready" || screen === "starting" ? screen : undefined;
    } catch {
      return undefined;
    }
  }
}

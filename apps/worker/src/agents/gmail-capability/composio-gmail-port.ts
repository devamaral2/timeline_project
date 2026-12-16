import type { Composio } from "@composio/core" with { "resolution-mode": "import" };
import type { GmailPort } from "./gmail-capability";

/** O Gmail pelo SDK `@composio/core`, carregado so na primeira chamada; a chave do projeto Composio nunca sai do servidor. */
export class ComposioGmailPort implements GmailPort {
  private sdk?: Promise<Composio>;

  constructor(private readonly apiKey: string) {}

  private composio(): Promise<Composio> {
    this.sdk ??= import("@composio/core").then(({ Composio }) => new Composio({ apiKey: this.apiKey }));
    return this.sdk;
  }

  async execute(userId: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
    const composio = await this.composio();
    const result = await composio.tools.execute(tool, { userId, arguments: args, dangerouslySkipVersionCheck: true });
    if (result.successful === false) throw new Error(result.error ?? `${tool} failed`);
    return result.data;
  }
}

/** A porta do ambiente: so com `COMPOSIO_API_KEY`; sem ela as ferramentas dizem que o Gmail nao esta configurado. */
export function gmailPortFromEnv(env: Record<string, string | undefined> = process.env): GmailPort | undefined {
  const key = env.COMPOSIO_API_KEY;
  return key ? new ComposioGmailPort(key) : undefined;
}

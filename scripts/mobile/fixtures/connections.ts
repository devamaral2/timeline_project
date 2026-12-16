/**
 * Fixtures das Conexões do Composio: as respostas de `GET /api/ai/connections`, `GET /api/ai/connections/toolkits` e
 * `POST /api/ai/connections`, validadas pelos schemas do contrato. O app não manda `callbackUrl`: o Composio mostra a
 * própria página de fim e o app relê as contas quando volta ao primeiro plano.
 */
import {
  composioConnectionsSchema,
  composioToolkitSchema,
  startComposioConnectionInputSchema,
  startComposioConnectionResultSchema,
} from "../../../packages/contracts/src/schemas";

const GMAIL = { slug: "gmail", name: "Gmail", logo: "https://logos.composio.dev/api/gmail", description: "E-mail do Google" };
const NOTION = { slug: "notion", name: "Notion", logo: null, description: null };
const GITHUB = { slug: "github", name: "GitHub", logo: "https://logos.composio.dev/api/github", description: "Código e issues" };

const GMAIL_ACCOUNT = { id: "ca_gmail", toolkit: GMAIL, status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-01T10:00:00.000Z" } as const;
const NOTION_ACCOUNT = { id: "ca_notion", toolkit: NOTION, status: "EXPIRED", alias: null, createdAt: "2026-12-02T10:00:00.000Z" } as const;
const GITHUB_ACCOUNT = { id: "ca_github", toolkit: GITHUB, status: "FAILED", alias: "trabalho", createdAt: "2026-12-03T10:00:00.000Z" } as const;

export function connectionsFixtures(): Record<string, unknown> {
  return {
    "connections-list": composioConnectionsSchema.parse({ configured: true, connections: [GMAIL_ACCOUNT, NOTION_ACCOUNT] }),
    "connections-list-reconnected": composioConnectionsSchema.parse({
      configured: true,
      connections: [GMAIL_ACCOUNT, { ...NOTION_ACCOUNT, status: "ACTIVE" }],
    }),
    "connections-list-with-github": composioConnectionsSchema.parse({ configured: true, connections: [GMAIL_ACCOUNT, NOTION_ACCOUNT, GITHUB_ACCOUNT] }),
    "connections-empty": composioConnectionsSchema.parse({ configured: true, connections: [] }),
    "connections-unconfigured": composioConnectionsSchema.parse({ configured: false, connections: [] }),
    "connections-toolkits": composioToolkitSchema.array().parse([GMAIL, NOTION, GITHUB]),
    "connections-toolkits-github": composioToolkitSchema.array().parse([GITHUB]),
    "connections-start-input": startComposioConnectionInputSchema.parse({ toolkit: "github" }),
    "connections-start-result": startComposioConnectionResultSchema.parse({ redirectUrl: "https://connect.composio.dev/link/lk_abc123" }),
  };
}

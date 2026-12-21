// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mcpSetups } from "@repo/contracts/access-key";
import { expect, test } from "vitest";

const runbook = readFileSync(resolve(__dirname, "../../../../../docs/runbook/mcp.md"), "utf8");

test("o que a tela copia é o que o runbook mostra, com o endereço de produção", () => {
  for (const setup of mcpSetups("https://api.braidapp.site/mcp", null)) expect(runbook, setup.id).toContain(`\n${setup.text}\n`);
});

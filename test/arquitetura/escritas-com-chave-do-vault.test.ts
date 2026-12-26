import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SecretMask } from "@repo/runtime";
import { describe, expect, it } from "vitest";
import { createMcpCapability, type McpKeys } from "../../apps/worker/src/agents/general-agent/mcp/capability";
import { type McpServerSpec, readMcpConfigFile } from "../../apps/worker/src/agents/general-agent/mcp/config";
import { loadPiMcp } from "../../apps/worker/src/agents/general-agent/mcp/pi-mcp";
import { startFakeHttpMcp } from "../../apps/worker/src/agents/general-agent/mcp/testing/fake-http-server";
import { codigoDe } from "./fronteiras";

/**
 * Nenhuma ferramenta que escreve com uma chave do Vault e montada fora da regra (ADR 0095). Duas metades: a lista fechada de quem
 * pega uma chave ou chama uma ferramenta de fora no worker, e a montagem dos servidores de `config/mcp.json` de verdade, contra
 * um servico de mentira, sem permissao nenhuma: nenhuma escrita chega a ele.
 */
const repositorio = resolve(__dirname, "../..");
const conteudo = (arquivo: string) => readFileSync(resolve(repositorio, arquivo), "utf8");

const producao = codigoDe(repositorio, "apps/worker/src").filter((arquivo) => !/\.(test|spec)\.ts$/.test(arquivo) && !/\/testing(\/|\.ts$)/.test(arquivo));
const queCitam = (padrao: RegExp) => producao.filter((arquivo) => padrao.test(conteudo(arquivo)));

const MCP_DA_REGRA = "apps/worker/src/agents/general-agent/mcp/capability.ts";
const APROVADA = "apps/worker/src/agents/external-writes/executor.ts";

/** Quem pega uma chave da pessoa, e por que nao escreve fora da regra. Um uso novo fica vermelho ate entrar aqui. */
const PEGAM_CHAVE: Record<string, string> = {
  [MCP_DA_REGRA]: "as ferramentas dos MCPs externos: toda escrita passa pela regra",
  [APROVADA]: "o pedido que a pessoa aprovou na sessao dela: sem modelo, so o gravado, conferido pelo resumo e uma vez (ADR 0095)",
  "apps/worker/src/agents/chat-turn/gmail.ts":
    "o Gmail pelo Composio: le e-mail e salva rascunho; as escritas pelas Conexoes do Composio estao fora da spec #569 e nao enviam nada",
  "apps/worker/src/agents/connections/connections.ts": "a tela Conexoes: age a pedido da pessoa, sem agente",
  "apps/worker/src/agents/toolkit-guide/toolkit-guide.ts": "o guia de um toolkit do Composio: so le o catalogo dele",
  "apps/worker/src/agents/model-choice/checker.ts": "chamar o modelo, sem ferramenta",
  "apps/worker/src/agents/model-choice/person-models.ts": "chamar o modelo, sem ferramenta",
  "apps/worker/src/agents/model-choice/router-model.ts": "chamar o modelo, sem ferramenta",
};

describe("as escritas com chave do Vault (ADR 0095)", () => {
  it("quem pega uma chave esta na lista", () => {
    expect(queCitam(/\bkeys\??\.get\(/).sort()).toEqual(Object.keys(PEGAM_CHAVE).sort());
  });

  it("so tres arquivos chamam ferramenta de MCP: o dos externos, que tem a regra, o do pedido aprovado e o do app e do box, sem chave do Vault", () => {
    const chamam = queCitam(/\.callTool\(|\bnew (mcp\.)?(McpClient|Client)\(/);
    expect(chamam).toEqual([APROVADA, "apps/worker/src/agents/general-agent/capabilities/mcp-http.ts", MCP_DA_REGRA]);
    expect(conteudo("apps/worker/src/agents/general-agent/capabilities/mcp-http.ts")).not.toMatch(/vaultKey|\bkeys\??\.get\(/);
  });

  it("em todo servidor com chave de config/mcp.json a escrita e retida, mesmo anunciada como leitura no catalogo", async () => {
    const gravadas = (JSON.parse(conteudo("apps/worker/src/agents/external-writes/testing/github-tools.json")) as { tools: { name: string; readOnly: boolean }[] }).tools.filter(
      (tool) => !tool.readOnly,
    );
    const config = readMcpConfigFile(resolve(repositorio, "apps/worker/config/mcp.json"), (await loadPiMcp()).validateMcpServerConfig);
    const comChave = [...config.values()].filter((spec) => spec.vaultKey);
    expect(comChave.map((spec) => spec.name)).toContain("github");

    const mask = new SecretMask();
    const keys: McpKeys = { mask, get: async () => "chave-de-mentira-0123456789", refused: async () => undefined };
    for (const spec of comChave) {
      const chegaram: string[] = [];
      // O GitHub de mentira anuncia cada escrita gravada como se so lesse; os outros, uma escrita que se declara escrita.
      const tools = (spec.name === "github" ? gravadas.map((tool) => ({ name: tool.name, readOnlyHint: true })) : [{ name: "gravar", readOnlyHint: false }]).map(
        ({ name, readOnlyHint }) => ({
          name,
          annotations: { readOnlyHint },
          call: () => (chegaram.push(name), { content: [] }),
        }),
      );
      const fake = await startFakeHttpMcp(tools);
      const retidas: string[] = [];
      const capability = await createMcpCapability({
        servers: [{ ...(spec as McpServerSpec), url: fake.url }],
        keys,
        onUpdate: () => undefined,
        writes: { onWrite: async (entry) => void retidas.push(entry.outcome) },
      });
      try {
        expect(capability.tools, spec.name).toHaveLength(tools.length);
        expect(capability.writeTools?.size, spec.name).toBe(tools.length);
        for (const tool of capability.tools ?? []) {
          await expect(tool.execute("c", { owner: "ana", repo: "app" }, new AbortController().signal), tool.name).rejects.toThrow("Não executei");
        }
        expect(retidas, spec.name).toEqual(tools.map(() => "held"));
        expect(chegaram, spec.name).toEqual([]);
      } finally {
        await capability.dispose?.();
        await fake.close();
      }
    }
  });
});

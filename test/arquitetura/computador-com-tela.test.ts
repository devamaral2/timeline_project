import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A tela e o navegador sao do computador da pessoa, no box (ADR 0065, ticket #440): o worker nao alcanca conteiner nenhum por linha de
 * comando, e as telas locais que sairam (a pasta, os servidores de MCP e as variaveis delas) nao voltam.
 */
const repositorio = resolve(__dirname, "../..");
const MCP_DO_WORKER = "apps/worker/config/mcp.json";

/** Os programas que mandam em conteiner. */
const DE_CONTEINER = /(^|[\s/;&|"'])(docker|podman|nerdctl|kubectl)($|[\s;&|"'])/;

function servidoresComConteiner(json: string): string[] {
  const { mcpServers } = JSON.parse(json) as { mcpServers: Record<string, { command?: string; args?: string[] }> };
  return Object.entries(mcpServers)
    .filter(([, { command = "", args = [] }]) => DE_CONTEINER.test([command, ...args].join(" ")))
    .map(([nome]) => nome);
}

/** Os nomes das telas locais. `agent-desktop` sozinho e a ferramenta que o box usa, e segue valendo. */
const NOMES_QUE_SAIRAM = /COMPUTER_USE|computer[-_]use-mcp|infra\/computer-use|webtop|agent-desktop-box|desktop-(browser|shell)|desktop_(browser|shell)/i;

const rastreados = () =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: repositorio, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\0")
    .filter((arquivo) => arquivo !== "" && arquivo !== "test/arquitetura/computador-com-tela.test.ts");

function conteudoDe(arquivo: string): string {
  try {
    const bytes = readFileSync(resolve(repositorio, arquivo));
    return bytes.includes(0) ? "" : bytes.toString("utf8");
  } catch {
    // Apagado na arvore de trabalho e ainda no indice.
    return "";
  }
}

describe("o computador com tela e do box (ADR 0065)", () => {
  it("nenhum servidor MCP do worker roda um programa que manda em conteiner", () => {
    expect(servidoresComConteiner(readFileSync(resolve(repositorio, MCP_DO_WORKER), "utf8"))).toEqual([]);
  });

  it("os nomes das telas locais nao voltam (pasta, servidores, variaveis)", () => {
    const arquivos = rastreados();
    expect(arquivos).toContain(MCP_DO_WORKER);
    const com = arquivos.flatMap((arquivo) => (NOMES_QUE_SAIRAM.test(arquivo) || NOMES_QUE_SAIRAM.test(conteudoDe(arquivo)) ? [arquivo] : []));
    expect(com).toEqual([]);
  });

  it("as regras pegam o que devem pegar e deixam passar o que vale", () => {
    const config = (command: string, args: string[] = []) => JSON.stringify({ mcpServers: { s: { command, args } } });
    for (const [command, args] of [["docker", ["exec", "-i", "c", "x"]], ["/usr/bin/docker", []], ["sh", ["-c", "docker exec c x"]], ["kubectl", ["exec"]], ["podman", []]] as const) {
      expect(servidoresComConteiner(config(command, [...args])), command).toEqual(["s"]);
    }
    expect(servidoresComConteiner(config("npx", ["-y", "firecrawl-mcp"]))).toEqual([]);
    for (const nome of ["COMPUTER_USE_DESKTOP_CONTAINER", "infra/computer-use", "agent-webtop", "webtop-browser", "mcp__desktop_shell__shell"]) {
      expect(NOMES_QUE_SAIRAM.test(nome), nome).toBe(true);
    }
    for (const nome of ["agent-desktop", "desktop_snapshot", "apps/desktop", "desktop_screenshot"]) expect(NOMES_QUE_SAIRAM.test(nome), nome).toBe(false);
  });
});

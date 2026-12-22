import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RAIZ_DO_REPOSITORIO } from "./varredura";

/**
 * O dono da maquina nao e mais um id combinado a mao: a maquina guarda a chave de acesso (`bak_`) do dono, e o auth diz de qual
 * usuario ela e. Nenhuma variavel que fixe o dono por id, nem um papel no lugar dela, volta. `AGENT_CONFIG_OWNER_USER_ID` (a edicao
 * de skills) ja saiu na #461 e nao entra aqui: o `\b` so casa o nome inteiro.
 */

/** Os nomes que dizem quem e o dono por id: o do Claude Code e do MCP, e o do box local. */
const PROIBIDOS = /\b(?:MCP_OWNER_USER_ID|AGENT_BOX_LOCAL_OWNER_USER_ID)\b/;

/**
 * O que conta a historia ou limpa o resto dela: as ADRs que a mudanca emenda, este teste e os arquivos que apagam o nome que uma
 * versao anterior deixou no `.env.local` ou no ambiente do box (e provam, nos testes, que ele nao vale mais).
 */
const HISTORIA = [
  /^docs\/adr\/(0019|0036|0037|0040|0070)-/,
  /^test\/residuos\/dono-da-maquina\.test\.ts$/,
  /^scripts\/worktree\/owner-key(\.test\.mjs|\.sh)$/,
  /^scripts\/onepassword\/loader\.test\.mjs$/,
  /^apps\/agent-box\/scripts\/local-owner(\.test)?\.mjs$/,
];

const versionados = () =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: RAIZ_DO_REPOSITORIO,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((arquivo) => {
      const caminho = join(RAIZ_DO_REPOSITORIO, arquivo);
      return arquivo !== "" && existsSync(caminho) && statSync(caminho).isFile();
    });

describe("dono da maquina", () => {
  it("nenhum arquivo fixa o dono por id: vale a chave de acesso que a maquina guarda", () => {
    const achados = versionados()
      .filter((arquivo) => !HISTORIA.some((padrao) => padrao.test(arquivo)))
      .flatMap((arquivo) => {
        if (PROIBIDOS.test(arquivo)) return [arquivo];
        return readFileSync(join(RAIZ_DO_REPOSITORIO, arquivo), "utf8")
          .split("\n")
          .flatMap((linha, indice) => (PROIBIDOS.test(linha) ? [`${arquivo}:${indice + 1}  ${linha.trim().slice(0, 120)}`] : []));
      });

    expect(achados.join("\n")).toBe("");
  });

  it("a regra pega os dois nomes e deixa passar o da edicao de skills", () => {
    expect(PROIBIDOS.test("MCP_OWNER_USER_ID=abc")).toBe(true);
    expect(PROIBIDOS.test("process.env.AGENT_BOX_LOCAL_OWNER_USER_ID")).toBe(true);
    expect(PROIBIDOS.test("AGENT_CONFIG_OWNER_USER_ID")).toBe(false);
    expect(PROIBIDOS.test("AGENT_BOX_OWNER_USER_ID")).toBe(false);
  });
});

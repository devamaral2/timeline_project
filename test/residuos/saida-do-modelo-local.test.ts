import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RAIZ_DO_REPOSITORIO } from "./varredura";

/**
 * O modelo local (Bonsai, ADR 0056) saiu do projeto (ADR 0062): o servidor, as variaveis dele e o interruptor da conferencia
 * de conteudo nao voltam. O nome segue so como valor historico de `routing.decision` e no nome antigo do artefato.
 */

/** Variaveis e caminho que nenhum arquivo versionado pode citar. */
const PROIBIDOS = /BONSAI_[A-Z_]+|AGENT_INJECTION_GUARD|apps\/bonsai/;

/** O que conta a historia: as ADRs antigas, a que as substitui e este teste. */
const HISTORIA = [
  /^docs\/adr\/(0056|0057|0062)-/,
  /^test\/residuos\/saida-do-modelo-local\.test\.ts$/,
];

const versionados = () =>
  execFileSync("git", ["ls-files", "-z"], { cwd: RAIZ_DO_REPOSITORIO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter((arquivo) => {
      const caminho = join(RAIZ_DO_REPOSITORIO, arquivo);
      // Um link para pasta tambem sai do `ls-files`, e o conteudo dele ja e varrido pelo caminho proprio.
      return arquivo !== "" && existsSync(caminho) && statSync(caminho).isFile();
    });

describe("saida do modelo local", () => {
  it("nao deixa o servidor nem as variaveis dele voltarem", () => {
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
});

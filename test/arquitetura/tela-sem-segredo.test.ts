import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A tela do computador nao tem segredo combinado (ADR 0065, ticket #445): o auth assina a credencial, a API so a repassa e o box a
 * confere com a chave publica.
 */
const repositorio = resolve(__dirname, "../..");

/** O que a API roda para servir a tela. */
const DA_TELA_NA_API = [
  "apps/api/src/api-core/computer/computer-screen-box.ts",
  "apps/api/src/features/get-computer-screen/get-computer-screen.route.ts",
  "apps/api/src/features/get-computer-screen/get-computer-screen.usecase.ts",
  "apps/api/src/http/computer-screen/screen-upgrade.ts",
];
/** Ler o ambiente, um segredo ou assinar e derivar: nada disso serve a tela. */
const SEGREDO_OU_ASSINATURA = /process\.env|serverEnv|SECRET|node:crypto|createHmac|createPrivateKey|\b(sign|derive)[A-Z]\w*\(/;
/** O que a API inteira nao pode conhecer: os segredos dos computadores e como se assina ou deriva algo para eles. */
const SEGREDO_DE_COMPUTADOR = /AGENT_BOX_\w*SECRET|AGENT_\w*SCREEN\w*|deriveUser\w*Secret|signRunToken/;
/** A credencial antiga da tela, que saiu. */
const O_QUE_SAIU = /AGENT_SCREEN_ROOT_SECRET|AGENT_BOX_SCREEN_SECRET|deriveScreenRoot|deriveUserScreenSecret|signScreenToken/;

const rastreados = () =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: repositorio, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\0")
    // A documentacao conta a historia; este arquivo cita os nomes para os recusar.
    .filter((arquivo) => arquivo !== "" && !arquivo.startsWith("docs/") && arquivo !== "test/arquitetura/tela-sem-segredo.test.ts");

function conteudoDe(arquivo: string): string {
  try {
    const bytes = readFileSync(resolve(repositorio, arquivo));
    return bytes.includes(0) ? "" : bytes.toString("utf8");
  } catch {
    // Apagado na arvore de trabalho e ainda no indice.
    return "";
  }
}

const deProducao = (arquivo: string) => arquivo.endsWith(".ts") && !/\.(test|spec)\.ts$/.test(arquivo);

describe("a tela do computador sem segredo combinado (ADR 0065)", () => {
  it("o que a API roda para a tela nao le ambiente nem segredo, e nao assina nada", () => {
    for (const arquivo of DA_TELA_NA_API) {
      const conteudo = readFileSync(resolve(repositorio, arquivo), "utf8");
      expect(conteudo.match(SEGREDO_OU_ASSINATURA)?.[0], arquivo).toBeUndefined();
    }
  });

  it("a API nao conhece segredo de computador, e do ambiente so le onde os boxes ficam", () => {
    const fontes = rastreados().filter((arquivo) => arquivo.startsWith("apps/api/src/") && deProducao(arquivo));
    expect(fontes).toEqual(expect.arrayContaining(DA_TELA_NA_API));
    expect(fontes.filter((arquivo) => SEGREDO_DE_COMPUTADOR.test(conteudoDe(arquivo)))).toEqual([]);

    const lidas = [...conteudoDe("apps/api/src/config/env.ts").matchAll(/read\("([A-Z_]*(?:BOX|SCREEN)[A-Z_]*)"\)/g)].map((match) => match[1]);
    expect(lidas.sort()).toEqual(["AGENT_BOX_NAMESPACE", "AGENT_LOCAL_BOX_URL"]);
  });

  it("os segredos da tela que sairam nao voltam, em codigo, script, manifesto ou configuracao", () => {
    expect(rastreados().filter((arquivo) => O_QUE_SAIU.test(conteudoDe(arquivo)))).toEqual([]);
  });

  it("as regras pegam o que devem pegar e deixam passar o que vale", () => {
    for (const trecho of ["process.env.X", "serverEnv.AUTH", 'from "node:crypto"', "signScreenToken(", "deriveUserBoxSecret("]) {
      expect(SEGREDO_OU_ASSINATURA.test(trecho), trecho).toBe(true);
    }
    for (const trecho of ["userBoxUrl(userId)", "SCREEN_CREDENTIAL_HEADER", "options.internalServiceKey"]) expect(SEGREDO_OU_ASSINATURA.test(trecho), trecho).toBe(false);
    expect(SEGREDO_DE_COMPUTADOR.test("AGENT_BOX_MASTER_SECRET")).toBe(true);
    expect(SEGREDO_DE_COMPUTADOR.test("AGENT_BOX_NAMESPACE")).toBe(false);
  });
});

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A lista de fronteiras de segurança (spec #555): cada fronteira aponta para o teste que a ataca, e todo caminho citado
 * existe. Uma fronteira nova ou alterada entra em docs/fronteiras-de-seguranca.md junto com o teste; o AGENTS.md cobra a regra.
 */
const repo = resolve(__dirname, "../..");
const read = (file: string) => readFileSync(resolve(repo, file), "utf8");
const pathsOf = (text: string) =>
  [...text.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1])
    .filter((value) => /^(apps|packages|test|ops|scripts|docs|\.github)\//.test(value));

describe("as fronteiras de seguranca", () => {
  const doc = read("docs/fronteiras-de-seguranca.md");
  const rows = doc.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| ---") && !line.startsWith("| Fronteira"));

  it("cada fronteira tem o teste que a ataca, e todo caminho citado existe", () => {
    expect(rows.length).toBeGreaterThanOrEqual(20);
    const missing: string[] = [];
    for (const row of rows) {
      const cells = row.split("|").slice(1, -1).map((cell) => cell.trim());
      expect(cells).toHaveLength(3);
      expect(pathsOf(cells[2] ?? "").length, row).toBeGreaterThan(0);
      for (const path of pathsOf(row)) if (!existsSync(resolve(repo, path))) missing.push(path);
    }
    expect(missing).toEqual([]);
  });

  it("o modelo de ameaca, o mapa de dados e a regra do guia apontam para a lista", () => {
    expect(read("SECURITY.md")).toMatch(/GitHub Security Advisory/i);
    expect(read("SECURITY.md")).toContain("docs/fronteiras-de-seguranca.md");
    expect(read("SECURITY.md")).toContain("DATA_HANDLING.md");
    expect(read("DATA_HANDLING.md")).toContain("Para onde os dados saem");
    expect(read("DATA_HANDLING.md")).toContain("Passa pelo sanitizador");
    expect(read("AGENTS.md")).toContain("docs/fronteiras-de-seguranca.md");
    expect(read("AGENTS.md")).toContain("test/arquitetura/fronteiras-de-seguranca.test.ts");
  });

  it("os destinos de dados principais estao no mapa", () => {
    const data = read("DATA_HANDLING.md");
    for (const target of [
      "Provedor de modelo",
      "OpenRouter",
      "Gmail",
      "Web",
      "MCPs externas",
      "ai-memory",
      "Box/computador",
      "Busca de lugares",
      "Transcrição de YouTube",
      "Backup local e destino externo",
    ]) {
      expect(data).toContain(target);
    }
  });
});

import { describe, expect, it } from "vitest";
import { asksForArtifactType } from "./artifact-type-request";

describe("asksForArtifactType", () => {
  it.each([
    "cria um modelo para minhas leituras, com páginas em destaque. hoje: Duna, ficção, 40 páginas",
    "Quero um modelo de design para minhas sessões de fisioterapia",
    "Por favor, você pode criar um novo tipo de artefato para as contas de luz?",
    "monta pra mim um layout para os treinos de natação: 22/12, 1400 m",
    "quero criar um tipo para vinhos",
    "põe um gráfico no meu modelo de Leitura",
    "apaga o meu modelo de natação",
  ])("manda criar ou mudar um tipo: %s", (text) => {
    expect(asksForArtifactType(text)).toBe(true);
  });

  it.each([
    "cria uma tarefa de revisar o modelo de contrato",
    "guarda a conta de luz de dezembro no meu modelo de conta de luz: 341,95 reais",
    "anota: ideia de modelo de negócio",
    "comprar modelo novo de tênis amanhã",
    "quero um modelo de IA mais barato",
    "fazer modelagem amanhã às 9h",
    "li 30 páginas do Duna ontem",
  ])("nao manda: %s", (text) => {
    expect(asksForArtifactType(text)).toBe(false);
  });
});

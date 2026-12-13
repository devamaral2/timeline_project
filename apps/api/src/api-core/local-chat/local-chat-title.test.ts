import { describe, expect, test } from "vitest";
import { CHAT_TITLE_CHARS, chatTitleOf } from "./local-chat-title";

describe("titulo da conversa por codigo", () => {
  test("a mensagem sem enfeite vira o titulo, com a primeira letra maiuscula", () => {
    expect(chatTitleOf("monte meus treinos da semana")).toBe("Monte meus treinos da semana");
  });

  test.each([
    ["Oi, monte meus treinos", "Monte meus treinos"],
    ["Olá! Bom dia. Quanto gastei em março?", "Quanto gastei em março"],
    ["boa tarde, tudo bem? preciso do resumo do dia", "Preciso do resumo do dia"],
    ["Por favor, agende uma reunião amanhã", "Agende uma reunião amanhã"],
    ["você pode agendar uma reunião amanhã?", "Agendar uma reunião amanhã"],
    ["Pode me ajudar a montar o treino de sábado", "Montar o treino de sábado"],
    ["me ajuda a escolher um nome", "Escolher um nome"],
    ["Eu queria saber quanto dormi ontem", "Saber quanto dormi ontem"],
    ["gostaria de revisar as tarefas atrasadas", "Revisar as tarefas atrasadas"],
  ])("tira saudacao e cortesia do comeco: %s", (text, title) => {
    expect(chatTitleOf(text)).toBe(title);
  });

  test("tira qualquer combinacao de saudacoes e cortesias do comeco", () => {
    expect(chatTitleOf("Oi, bom dia! Por favor, você pode me ajudar a planejar a viagem?")).toBe("Planejar a viagem");
    expect(chatTitleOf("Olá, eu queria, por favor, ver a agenda")).toBe("Ver a agenda");
  });

  test("so tira do comeco: a mesma palavra no meio da frase fica", () => {
    expect(chatTitleOf("Diga oi para a Ana e peça por favor o relatório")).toBe("Diga oi para a Ana e peça por favor o…");
    expect(chatTitleOf("Apague o ponto final.")).toBe("Apague o ponto final");
  });

  test("nao come o comeco de uma palavra que so se parece com a cortesia", () => {
    expect(chatTitleOf("Poderosa rotina de treino")).toBe("Poderosa rotina de treino");
    expect(chatTitleOf("Oitavas de final: quando joga?")).toBe("Oitavas de final: quando joga");
  });

  test("tira o comando do comeco", () => {
    expect(chatTitleOf("/modelo monte meus treinos")).toBe("Monte meus treinos");
    expect(chatTitleOf("/model oi, quanto gastei?")).toBe("Quanto gastei");
    expect(chatTitleOf("/agenda /model por favor, liste as tarefas")).toBe("Liste as tarefas");
  });

  test("tira a pontuacao do fim, e so a do fim", () => {
    expect(chatTitleOf("Quanto gastei hoje?!")).toBe("Quanto gastei hoje");
    expect(chatTitleOf("Reunião às 14h: pauta, ata.")).toBe("Reunião às 14h: pauta, ata");
    expect(chatTitleOf("e agora...")).toBe("E agora");
  });

  test("a mensagem longa corta perto de 40 caracteres numa fronteira de palavra, com reticencias", () => {
    const title = chatTitleOf("Monte meus treinos da semana: força na terça e na quinta, corrida no sábado");
    expect(title).toBe("Monte meus treinos da semana: força na…");
    expect(title.length).toBeLessThanOrEqual(CHAT_TITLE_CHARS + 1);
    expect(title.endsWith("…")).toBe(true);
  });

  test("a mensagem que cabe em 40 caracteres nao ganha reticencias", () => {
    const text = `${"a".repeat(CHAT_TITLE_CHARS - 1)}b`;
    expect(chatTitleOf(text)).toBe(text.replace(/^a/, "A"));
  });

  test("a palavra sem espaco maior que o limite e cortada no limite", () => {
    expect(chatTitleOf("x".repeat(100))).toBe(`X${"x".repeat(CHAT_TITLE_CHARS - 1)}…`);
  });

  test("espacos e quebras de linha viram um espaco so", () => {
    expect(chatTitleOf("  Oi,\n\n  monte   o\ttreino  ")).toBe("Monte o treino");
  });

  test("mensagem so de saudacao, de cortesia ou de comando: nada sobra", () => {
    for (const text of ["Oi", "Olá, bom dia!", "Por favor", "/agenda", "/model oi", "  ", "?!"]) {
      expect(chatTitleOf(text)).toBe("");
    }
  });
});

import { describe, expect, it } from "vitest";
import { ARQUIVOS_COM_OUTRO_EVENTO, EXCECOES, EXCECOES_DE_LINHA, RAIZES, contextoDeEventoDeDom, linhaTemResiduo, varrer } from "./varredura";

describe("varredura de residuos de evento", () => {
  it("nao deixa nenhum residuo fora da lista de excecoes", () => {
    const residuos = varrer();
    const mensagens =
      residuos.length === 0
        ? []
        : [
            `Residuo(s) de "event"/"evento" (${residuos.length}). Troque pelo nome de tarefa:`,
            ...residuos.slice(0, 50).map((r) => `  ${r.arquivo}${r.linha ? `:${r.linha}` : ""}  ${r.texto.slice(0, 160)}`),
            ...(residuos.length > 50 ? [`  ... e mais ${residuos.length - 50}`] : []),
          ];
    expect(mensagens.join("\n")).toBe("");
  });

  it("acha o nome da entidade em identificador, texto e rota", () => {
    for (const linha of [
      "export type EventDto = {}",
      "const eventId = 1",
      'fetch("/api/events")',
      "<h1>Novo evento</h1>",
      "create_event",
      "CREATE TABLE events (id text)",
      "// os eventos acompanhados",
    ]) {
      expect(linhaTemResiduo(linha), linha).toBe(true);
    }
  });

  it("libera as excecoes: DOM, teclado, handlers, text/event-stream e verbos", () => {
    for (const linha of [
      "window.addEventListener('keydown', onKey)",
      "function onKey(event: KeyboardEvent) {}",
      "onClick={(event) => open(event)}",
      "event.preventDefault();",
      "const tecla = event.key;",
      "return new Response(body, { headers: { 'content-type': 'text/event-stream' } });",
      "fireEvent.click(botao); await userEvent.type(campo, 'a')",
      "const evitar = preventDefault",
      "pointer-events: none;",
    ]) {
      expect(linhaTemResiduo(linha, true), linha).toBe(false);
    }
  });

  it("libera a palavra da pessoa so nas frases dos prompts que ensinam o que e um evento", () => {
    const frases = [
      "O que a pessoa chama de **evento** ou **compromisso** é sempre tarefa de referência",
      "(tarefas e eventos da agenda). Um evento ou um compromisso é uma tarefa da agenda do próprio app: ('marca um evento de ensaio')",
    ];
    for (const frase of frases) {
      expect(linhaTemResiduo(frase), frase).toBe(false);
      // A liberacao e da palavra em portugues: identificador na mesma linha continua residuo.
      expect(linhaTemResiduo(`${frase} eventId`), frase).toBe(true);
    }
    for (const linha of ["o evento criado pela pessoa", "Um evento por dia"]) {
      expect(linhaTemResiduo(linha), linha).toBe(true);
    }
  });

  it("libera `hookEventName` so como campo da resposta de um hook do Claude Code", () => {
    expect(linhaTemResiduo(`'{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $context}}'`)).toBe(false);
    for (const linha of ["const hookEventName = nome;", "hookEventName: tarefa.name,", `{ eventName: "SessionStart" }`]) {
      expect(linhaTemResiduo(linha), linha).toBe(true);
    }
  });

  it("libera o parametro `event` da revisao de pull request so no catalogo do GitHub e no formato dele", () => {
    const catalogo = "apps/worker/src/agents/external-writes/github-catalog.ts";
    const linhas = [
      'if (args.event === "COMMENT" || (args.method === "create" && args.event === undefined)) return found("pull_request.comment", known);',
      '{ pullNumber: 7, method: "create", event: "APPROVE" }',
      '{"params": ["body", "commitID", "event", "method"], "enums": {"event": ["APPROVE", "REQUEST_CHANGES", "COMMENT"]}}',
      'method: "Ação pedida", event: "Tipo da revisão",',
    ];
    for (const linha of linhas) {
      expect(linhaTemResiduo(linha, false, catalogo), linha).toBe(false);
      expect(linhaTemResiduo(linha, false, "apps/worker/src/agents/external-writes/executor.ts"), linha).toBe(true);
      expect(linhaTemResiduo(`${linha} eventId`, false, catalogo), linha).toBe(true);
    }
    for (const linha of ["const nome = args.event;", 'event: "criada",', "return event;", "// o evento da revisao"]) {
      expect(linhaTemResiduo(linha, false, catalogo), linha).toBe(true);
    }
  });

  it("so libera `event.type`, `event.data` e afins em arquivo com handler ou listener de DOM", () => {
    const dominio = ["const tipo = event.type;", "return event.data;", "if (event.error) throw event.error;"];
    for (const linha of dominio) expect(linhaTemResiduo(linha, false), linha).toBe(true);
    for (const linha of dominio) expect(linhaTemResiduo(linha, true), linha).toBe(false);

    expect(contextoDeEventoDeDom("function onKey(event: KeyboardEvent) {}")).toBe(true);
    expect(contextoDeEventoDeDom("window.addEventListener('keydown', fn);")).toBe(true);
    expect(contextoDeEventoDeDom("onClick={(event) => open(event)}")).toBe(true);
    expect(contextoDeEventoDeDom("const tipo = event.type;")).toBe(false);
  });

  it("varre tambem scripts, infra, ambiente da raiz e runbooks", () => {
    for (const raiz of ["scripts", "infra", ".env.example", "docs/runbook", ".agents/docs"]) {
      expect(RAIZES, raiz).toContain(raiz);
    }
  });

  it("varre os pacotes sem banco (roteamento, voz e Claude Code) e nao varre os agentes, onde a palavra e do log", () => {
    for (const raiz of ["packages/domain", "packages/routing", "packages/voice", "packages/sanitizer", "packages/claude-code", "packages/agent-files"]) expect(RAIZES, raiz).toContain(raiz);
    expect(RAIZES).not.toContain("packages/agents");
  });

  it("mantem a lista de excecoes curta e com motivo", () => {
    for (const e of [...EXCECOES, ...EXCECOES_DE_LINHA, ...ARQUIVOS_COM_OUTRO_EVENTO]) expect(e.motivo.length).toBeGreaterThan(10);
    // Teto: 13 palavras/linhas excetuadas e 6 grupos de arquivos (Auth, licencas, migrations, historico do pipeline antigo, testes do nome antigo).
    expect(EXCECOES.length + EXCECOES_DE_LINHA.length).toBeLessThanOrEqual(13);
    expect(ARQUIVOS_COM_OUTRO_EVENTO.length).toBeLessThanOrEqual(6);
  });
});

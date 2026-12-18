---
status: proposed
date: 2026-12-17
---

# Compactação, skills, AGENTS.md e tools do coder são nossos, sem o SDK do pi-coding-agent

## Contexto

O `pi-coding-agent` traz tudo o que falta ao agente geral: compactação automática, skills, `AGENTS.md`, tools de código, MCP
e codemode. Só que vem junto com a sessão dele em JSONL, a TUI e as extensões. O dono decidiu não adotar o SDK
(`createAgentSession`) e manter o laço que já controlamos no `pi-agent-core`.

## Decisão

1. **Pacotes que entram**, na mesma versão do `pi-agent-core` (hoje 1.9.1):
   - `@earendil-works/pi-mcp`, o cliente MCP, que depende só de `cross-spawn` e `pi-schema`;
   - `@earendil-works/pi-codemode`, a sandbox QuickJS, que depende só de `quickjs-wasi`.
2. **O `@earendil-works/pi-coding-agent` não entra** como dependência.
3. **Escritos por nós**:
   - a compactação, no `transformContext`, com o resumo gravado no log da execução;
   - as skills, com a tool `read_skill`;
   - a montagem do `AGENTS.md`;
   - as tools do coder.
4. Nas partes com armadilha, **portamos** o código do `pi-coding-agent` (MIT) com atribuição no cabeçalho do arquivo:
   - o ponto de corte, a contagem e o prompt da compactação;
   - o `edit-diff` (busca tolerante);
   - o `truncate`.
5. Compactação: automática a 80% da janela do modelo, guardando os últimos 20 mil tokens, configurável por papel. Também
   manual, por `/compact`. Entre turnos de conversa, o histórico passa a ter um orçamento de tokens com resumo, no lugar das
   últimas 20 trocas.

## Consequências

- Atualizar o pi exige atualizar os três pacotes juntos e rever o código portado.
- Nenhuma regra do toolcraft depende mais de eventos de extensão do Pi de linha de comando. Elas viram regras das tools e do
  `beforeToolCall`.

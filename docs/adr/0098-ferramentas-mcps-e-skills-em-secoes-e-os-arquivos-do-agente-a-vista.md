---
status: accepted
date: 2026-12-27
---

# Ferramentas, MCPs e skills em seções próprias, e os arquivos do agente e das skills à vista

Pedido do dono do repo em 27/12/2026: "deve ter uma distinção clara do que é tool, mcp e skill e também o arquivo agent daquele agente.
Para o arquivo agents e skills devemos poder acessar os arquivos dos mesmos, incluindo resources e outras coisas além do skill.md".
Emenda a [ADR 0096](./0096-recursos-de-cada-agente-escolhidos-pela-pessoa.md) (os grupos da ficha) e a
[ADR 0097](./0097-skills-que-vem-com-o-app-e-skills-que-a-pessoa-instala.md) (como se lê uma skill).

> Emendada pela [ADR 0102](./0102-cinco-permissoes-no-lugar-dos-tres-niveis.md): acima das seções ficam cinco permissões, no lugar dos três níveis.

## Contexto

A ficha tinha um cartão só, com seis grupos. "Ferramentas e MCP" misturava os servidores de fora com o codemode, e nada dizia em que uma
skill é diferente de uma ferramenta. O texto que o agente segue (o `AGENTS.md` do acesso) não aparecia em lugar nenhum, e de uma skill só
se via o nome, uma frase e, na instalada, um link para o GitHub.

## Decisão

1. **Uma seção por tipo de coisa**, cada uma com uma frase que diz o que ela é: Instruções, Ferramentas (App, Internet, Computador e
   Scripts), MCP, Skills e Comandos. Os recursos `mcp.*` passam para um grupo próprio, `mcp`. Os ids não mudam, então o que cada agente
   guarda continua valendo, sem migração.
2. **Instruções abre o `AGENTS.md` do agente**: a base do acesso escolhido e, no fim, o nome e o "Como trabalhar" que estão no rascunho,
   montados pela mesma função que o worker usa (`personAgentInstructions`, em `@repo/contracts`).
3. **Cada skill abre os arquivos dela**, a do app e a instalada: o `SKILL.md` e todos os de apoio, com o caminho de cada um.
4. **É só leitura.** A base do acesso e as skills do app mudam por PR, e a instalada fica na versão que a pessoa viu (ADR 0097). O que ela
   escreve continua sendo "Como trabalhar".
5. **A API lê do disco as pastas `roles` e `skills` do worker**, que já estão na mesma imagem, sem importar código dele. O pedido traz o id
   de um recurso, o de uma skill instalada ou o nome de um papel, nunca um caminho: a pasta sai de uma lista fechada, e a resposta traz
   todos os arquivos dela de uma vez.

## Limites

- O `AGENTS.md` mostrado não é o prompt inteiro: a lista das skills, a data, a regra da moldura de conteúdo e o que a conversa acrescenta
  são montados a cada execução.
- Agente no Claude (local) não usa a base do acesso: só recebe o nome e o "Como trabalhar". O aviso da ficha diz isso.
- O Verificador e o Subagente não têm a seção Instruções: nenhum dos dois parte do `AGENTS.md` de um papel.
- Da skill instalada aparece o que foi guardado: imagens e arquivos grandes demais ficaram de fora na instalação.

## Consequências

- Grupo novo de recursos entra numa seção de `FEATURE_SECTIONS` (web) e de `FeatureSection` (Android), conferidas pela mesma fixture.
- Quem mudar de lugar `apps/worker/roles` ou `apps/worker/skills` muda também `worker-agent-files.ts`, na API.

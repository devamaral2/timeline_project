---
status: accepted
date: 2026-12-27
---

# Ferramentas, MCPs e skills em seções próprias, e os arquivos do agente e das skills à vista

Pedido do dono do repo em 27/12/2026: "deve ter uma distinção clara do que é tool, mcp e skill e também o arquivo agent daquele agente.
Para o arquivo agents e skills devemos poder acessar os arquivos dos mesmos, incluindo resources e outras coisas além do skill.md".
Emenda a [ADR 0096](./0096-recursos-de-cada-agente-escolhidos-pela-pessoa.md) (os grupos da ficha) e a
[ADR 0097](./0097-skills-que-vem-com-o-app-e-skills-que-a-pessoa-instala.md) (como se lê uma skill).

> Emendada pela [ADR 0109](./0109-cinco-permissoes-no-lugar-dos-tres-niveis.md): acima das seções ficam cinco permissões, no lugar dos três níveis.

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

## Emenda de 01/01/2027: nomes originais e sinais

Pedido do dono do repo: "não é exibido o nome verdadeiro da skill, ele é meio que traduzido e prefiro ter o nome e description
originais", e depois "remova os toggles por ícones + e -, chama menos atenção para o que não é importante".

1. **Skills e servidores MCP aparecem com o nome e a descrição deles**: os do `SKILL.md` e os de `apps/worker/config/mcp.json`. A ficha lê
   a cópia que está em `agent-features`, e dois testes do worker a comparam com os arquivos: atualizar uma skill sem atualizar a lista
   quebra o teste. As ferramentas do app, as permissões e o grupo continuam com nome em português, porque um interruptor junta várias
   ferramentas e não há um nome original só.
2. **O que a descrição original não diz vem à parte** (`condition`): "Só se você pedir", na skill com `disable-model-invocation`, e
   "Precisa de Tela inteira", na `agent-desktop`.
3. **O interruptor é um sinal**: menos no que está ligado, mais no que está de fora. Continua sendo um interruptor para o leitor de tela,
   na linha inteira.

O aviso que o agente recebe do que a pessoa desligou também passa a citar o servidor MCP pelo nome original.

## Segunda emenda de 01/01/2027: abas, tags e busca

O dono do repo pediu uma escolha rápida e direta, com "tags para ficar mais fácil de identificar" e categorias, e escolheu o desenho "Por
tipo". A ficha inteira numa coluna só passava de 50 interruptores.

1. **A ficha mostra uma linha por tipo, e a escolha fica num painel por cima dela**, com uma aba para Skills, MCP, Ferramentas e Comandos.
   É a mesma faixa de abas de Tarefas e Artefatos. Instruções continua na ficha: é um arquivo para ler, não uma escolha.
2. **As skills do app se dividem por assunto** (`topic`): Internet, Computador, Código, Planejar e Conversa. As da pessoa ficam antes, em
   "Suas", sem assunto.
3. **Cada recurso do app tem tags** (`tags`), que filtram a aba. Com uma tag escolhida, "Ligar tudo" vale só para o que está à vista. A
   lista curta não mostra filtro, e a skill da pessoa não tem tag.
4. **A busca olha todas as abas** e procura no nome, na descrição, nas tags e no nome do grupo. O resultado não tem "Ligar tudo": a pessoa
   está atrás de uma coisa, não de um grupo.

O assunto e as tags são **nossos**, escritos em `agent-features`: nem o `SKILL.md` nem o servidor MCP os traz, e a ficha continua a mostrar o
nome e a descrição originais. São só da tela: o que o agente guarda e o que o worker lê não mudou (o grupo `skills` continua um só em
`@repo/contracts`).

## Limites

- O `AGENTS.md` mostrado não é o prompt inteiro: a lista das skills, a data, a regra da moldura de conteúdo e o que a conversa acrescenta
  são montados a cada execução.
- Agente no Claude (local) não usa a base do acesso: só recebe o nome e o "Como trabalhar". O aviso da ficha diz isso.
- O Verificador e o Subagente não têm a seção Instruções: nenhum dos dois parte do `AGENTS.md` de um papel.
- Da skill instalada aparece o que foi guardado: imagens e arquivos grandes demais ficaram de fora na instalação.

## Consequências

- Grupo novo de recursos entra numa aba de `FEATURE_TABS` (web) e de `FeatureTab` (Android), conferidas pela mesma fixture.
- Skill nova do app precisa de `topic` e de `tags` em `agent-features`: um teste de `@repo/contracts` quebra sem eles.
- Quem mudar de lugar `apps/worker/roles` ou `apps/worker/skills` muda também `worker-agent-files.ts`, na API.

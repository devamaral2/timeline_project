---
status: accepted
date: 2026-12-23
---

# Telas geradas: o agente desenha dentro da resposta, em OpenUI Lang, com os componentes do app

A resposta do agente no chat continua sendo markdown e pode trazer um bloco cercado ` ```openui-lang `. Dentro dele o agente
escreve um pequeno programa na linguagem da [OpenUI](https://www.openui.com/), e o app o desenha com os próprios
componentes: números, gráficos, agenda de um dia, tabela, caminhos a escolher, botões e formulário. Tocar num botão ou enviar
um formulário manda uma mensagem na conversa, como se a pessoa a tivesse escrito.

## Contexto

O agente só respondia em texto. Uma semana de treinos virava uma lista de números, e uma pergunta com cinco dados que faltam
virava cinco idas e vindas. Montar uma tela fixa para cada caso não acompanha o que as pessoas pedem.

A OpenUI resolve três partes disso: uma linguagem curta (menos tokens do que JSON), um parser que aceita a resposta pela
metade enquanto ela chega, e a geração do prompt a partir da mesma biblioteca de componentes que desenha.

## Decisão

1. **O vocabulário é nosso.** `packages/generative-ui` define 24 componentes em português, com `@openuidev/lang-core`. É a
   fonte única: o worker tira dali a seção do prompt, o web liga cada nome a um desenho e o Android lê os mesmos nomes. Não
   usamos `@openuidev/react-ui`: ele traria outra identidade visual e outro jogo de componentes. Números, gráficos, partes,
   tabelas e seções são desenhados com os blocos dos artefatos (ADR 0074).
2. **A tela viaja dentro do texto da resposta.** Nenhuma tabela, contrato ou rota muda, e o histórico que o modelo lê já
   inclui o que ele desenhou. O prompt pede que o texto antes do bloco baste
   sozinho, porque nem todo lugar desenha; o modelo nem sempre cumpre.
3. **Um botão só fala.** Não ligamos `Query`, `Mutation` nem ferramentas da OpenUI. Quem escreve na agenda continua sendo o
   agente, pelas capabilities e com as regras de sempre. Assim um programa gerado não ganha permissão nenhuma.
4. **Nada de fora entra.** Não há componente de imagem, e um link só abre se for `http(s)`.
5. **Resposta antiga fica só para ver.** Botões e formulário valem na última mensagem, com o chat livre, a mesma regra dos
   botões de escolha. Um programa que não se lê vira um aviso, nunca código na tela.
6. **O Android tem leitor próprio** (`domain/generativeui`), só da parte da linguagem que o prompt ensina. A biblioteca
   Kotlin da OpenUI é testada com um Kotlin mais novo do que o do app. A fixture `generative-ui` compara as árvores do nosso
   leitor com as do parser da OpenUI.

Quem desenha: o destino do agente geral, a consulta e o modo modelo (pi e Claude Code). Ficam sem tela a execução agendada, a
rota `/assistente` do web e o desktop, que põe no lugar da tela uma linha dizendo onde vê-la. O painel do assistente do
Android a desenha só para ver.

No agente geral as instruções das telas entram em todo turno de conversa, qualquer que seja o **Papel** (ADR 0051) e também na
conversa com o Gmail ligado, sempre na mesma posição: logo depois das instruções do agente ou do papel. A execução agendada
usa o mesmo agente e não as recebe: o resultado dela é lido em texto.

## Consequências

- O prompt desses destinos cresce cerca de 5 mil caracteres por turno, na parte fixa que o cache do provedor aproveita.
- `packages/generative-ui` entra na imagem da API e do worker (a mesma, em dois pods, ADR 0058 e 0071) e na construção do web:
  uma mudança nele reconstrói as duas.
- Um componente novo pede o vocabulário, o desenho no web (o tipo não compila sem ele) e o desenho no Android (o teste do
  vocabulário falha sem ele).
- As versões da OpenUI ficam fixas (1.3.1). O script de instalação dela, que manda telemetria, está bloqueado em
  `pnpm-workspace.yaml`, e o painel de desenvolvimento, que baixa código de um CDN, está desligado em `devtools-off.ts`.

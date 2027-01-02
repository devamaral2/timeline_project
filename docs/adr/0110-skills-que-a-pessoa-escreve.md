---
status: accepted
date: 2026-12-31
---

# Skills que a pessoa escreve na ficha do agente

Pedido do dono do repo em 31/12/2026: poder criar uma skill, além de instalar. Emenda a
[ADR 0097](./0097-skills-que-vem-com-o-app-e-skills-que-a-pessoa-instala.md), que tinha deixado de fora colar um texto.

## Contexto

Quem quer ensinar um jeito de trabalhar ao agente precisava publicar uma skill num repositório do GitHub, ou escrever tudo em "Como
trabalhar", que entra em todo pedido daquele agente e em mais nenhum.

## Decisão

1. **"Criar skill" fica ao lado de "Instalar skill"**, na ficha. A pessoa escreve o nome, a descrição (quando usar) e as instruções; o
   app monta o `SKILL.md`, com o nome e a descrição sempre entre aspas, para nenhum texto virar outra linha do cabeçalho.
2. **Fica na mesma tabela das instaladas** (`person_skills`), com a origem vazia (`source`, `path`, `commit` e `tree`): é assim que o app
   sabe que ela foi escrita. O limite de 50, a lista de cada agente e a montagem no worker são os mesmos.
3. **O nome vira o do padrão**: "Notas da Versão" é guardada como `notas-da-versao`. Não pode repetir o de uma skill do app nem o de
   outra da pessoa. No máximo 64 caracteres no nome, 1.024 na descrição e 20.000 nas instruções, o teto de texto da API.
4. **A nova entra ligada só no agente aberto**, e só quando a pessoa o salva, como a instalada.
5. **Editar troca o texto inteiro, na hora, em todos os agentes que a usam**: o id não muda. Vale a última gravação. Só a escrita se
   edita; a instalada continua na versão que a pessoa viu.
6. **Só a sessão da pessoa escreve**, como nas demais rotas de skills. O texto passa pela recusa de dado sensível antes de ser guardado.
7. **Ela não traz programas**: é um arquivo só, e nunca pede o computador nem fica só a pedido.

## Por que não uma tabela nova

O agente não distingue as duas: lê o texto e segue. Duas tabelas pediriam dois limites, duas listas em `person_agents` e a mesma regra de
nome conferida entre elas.

## Limites

- Sem arquivos de apoio, histórico de versões ou aviso de edição ao mesmo tempo em duas telas.
- O agente ainda não escreve nem instala uma skill pela conversa. Isso pede uma confirmação da pessoa, e fica para outra decisão.
- O texto não passa pela conferência de injeção, pelo mesmo motivo da ADR 0097; aqui quem o escreveu é a própria pessoa.

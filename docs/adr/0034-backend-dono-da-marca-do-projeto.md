---
status: accepted
date: 2026-12-07
---

# O backend é o dono da marca do projeto

Spec #293, entregue em fatias; este ADR nasce com a fatia do catálogo (#294). Substitui o item 6 da
[ADR 0022](./0022-projeto-em-toda-tarefa.md) (a marca como regra pura em `packages/theme`) e o que as notas de 2026-12-04
e 2026-12-05 dela dizem sobre onde moram os glifos e as cores. Altera a
[ADR 0027](./0027-link-da-agenda-somente-leitura.md): o visitante do link da agenda ganha uma leitura.

## Contexto

A marca do projeto (o glifo e a cor) não era a mesma em todas as plataformas: o desktop ignorava a escolha da pessoa, e
o backend não sabia qual marca estava em uso, porque cada app a calculava do nome com a própria cópia da regra. O
catálogo de glifos estava repetido no tema compartilhado, nos contratos, na API, numa restrição do banco, no Android e no
desktop: um glifo novo pedia mexer em todos e publicar o APK e o desktop.

## Decisão

1. **O catálogo mora no banco da API**: categorias, glifos (com os traços) e cores, nas tabelas
   `project_glyph_categories`, `project_glyphs` e `project_colors`. O sorteio automático também é dado dele
   (`auto_position`, os 15 glifos e o lugar de cada um). **Muda só por migration**; não há tela nem rota de edição. A
   carga inicial (`0015_catalogo_da_marca_do_projeto`) foi gerada por programa a partir da definição que havia em
   `packages/theme`, com os mesmos ids, rótulos, traços e ordem.
2. **`GET /api/projects/mark-catalog` entrega o catálogo**, com a grade (16) e a espessura (1,4) do desenho e uma
   versão. A versão é o hash do conteúdo, então nenhuma migration a atualiza à mão. Ela sai também no `ETag`, entre
   aspas duplas: o pedido que devolve esse `ETag` (a versão **com** as aspas) em `If-None-Match` recebe 304 sem corpo.
   O sorteio não vai na resposta.
3. **O visitante do link da agenda lê o catálogo** (lista do gateway e `sharedRead` na rota): não há dado de usuário
   nele, e sem ele o visitante não desenha as marcas. As outras rotas de projeto continuam fechadas para ele.
4. **A marca em uso é gravada no projeto** (glifo, se ele foi escolhido, e matiz), e a regra automática passa a ser do
   domínio da API. O glifo automático é resolvido uma vez, na criação.
5. **Os clientes só desenham o que o servidor manda**, com o catálogo em cache; nenhum calcula glifo ou cor do nome. O
   tom (luminosidade, croma e o cinza do neutro) continua sendo do tema de cada plataforma.

Os itens 1 a 3 valem desde #294, o 4 desde #295 e o 5 desde #296 (web), #297 (Android) e #298 (desktop). O #299 removeu
as cópias que sobravam: o catálogo e a regra automática de `packages/theme` (o `hueForTag` das tags fica) e as listas
fechadas dos contratos, onde o glifo e a cor passaram a ser texto, o id de um item do catálogo que só o servidor confere.

## Alternativas rejeitadas

- Manter a regra no pacote de tema, compartilhada por fixture: o desktop não é TypeScript, e todo glifo novo continuaria
  pedindo uma publicação de cada app.
- O catálogo num arquivo no código da API: os projetos não poderiam apontar para ele por chave estrangeira, e as listas
  fixas na restrição do banco continuariam.
- Um número de versão mantido à mão: esquecê-lo deixaria os apps com o catálogo velho sem nenhum erro.

## Consequências

- Acrescentar um glifo passa a ser uma migration. Ele entra sem `auto_position`, então não muda a marca de projeto
  nenhum.
- Um APK anterior ao #297 continua desenhando certo, mas não desenha glifos acrescentados depois (o catálogo dele é o que
  foi publicado com ele) e mostra um glifo automático como escolhido no resumo da aparência. Salvar a aparência nele grava
  o automático como escolhido; o desenho não muda.

## Nota de 2026-12-21: o enquadramento do glifo é do cliente

O catálogo continua mandando a grade e os traços, mas os clientes já não desenham o glifo na grade inteira com a
`strokeWidth` dele: cada um centra o desenho pela própria caixa, leva o lado maior a 12,6 de 16 e fixa o traço na tela
(1,5 a 14 px, 1,6 a 16, 2 a 24). A conta é a do `lib/projects/glyph-frame.ts` no web e a do
`domain/project/GlyphFrame.kt` no Android, conferidas uma contra a outra por fixture. O desktop ainda usa a grade e a
espessura do catálogo.

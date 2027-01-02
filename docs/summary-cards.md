# Fichas de notícias, de resumo de e-mail, de resumo do WhatsApp e de transcrição

Notícias (`news`), Resumo de e-mail (`email_summary`), Resumo de WhatsApp (`whatsapp_summary`) e Transcrição (`youtube_transcript`) continuam
guardando um texto em markdown (`{ body }`), que a pessoa lê e edita como nota. No detalhe do artefato
e dentro da tarefa, quando o texto tem títulos, a tela o mostra em **fichas**: os números no topo e um
cartão por item. Um texto sem título nenhum aparece como o markdown de sempre. Dentro da tarefa, onde
pode haver vários artefatos, nenhuma ação das fichas sai preenchida, e no web elas assentam sobre o
plano para se destacar do cartão da tarefa.

Cada um é um tipo de artefato próprio, com gaveta, rótulo e ícone seus na lista. O documento que o
pedido de transcrição grava na Leitura diária nasce `youtube_transcript`, já com "Transcrição na fila"; a
página lida é `web_page`, que não sai em fichas: o texto dela é o da página, não um resumo. O autor, a data
e o resumo das duas vêm acima do texto (ADR 0111). A migration `0002_transcricao_do_youtube` mudou o tipo dos
documentos de pedidos anteriores, que nasciam como nota.

Por segurança, a nota que abre com a linha `Fonte:` de um vídeo do YouTube e tem trechos marcados
(`{#t-125}`) também sai em fichas, lida como transcrição (`summaryCardsTypeOf`). Enquanto a transcrição
não chega (ou quando ela falha), o documento do vídeo não tem trecho nenhum e aparece como markdown.

Nada novo é guardado: as fichas são uma leitura do texto. Quem escreve é o agente, pelo MCP
(`create_artifact`, `update_artifact`), e a descrição do campo `body` traz este formato.

## Como cada resumo nasce em fichas

- **Vídeo do YouTube**: o documento só sai do pedido de transcrição
  (`apps/api/src/features/request-transcription`), que o monta por código com o player e os trechos.
  Todo caminho que "guarda um vídeo" vira esse pedido: a extensão e o "Adicionar vídeo"; o link sozinho
  no chat; a página de um vídeo mandada a `POST /api/tasks/daily-reading`; e um artefato novo que é só o
  link de um vídeo (`youtube_transcript` sem trechos marcados, ou `text` com o link e no máximo uma linha
  em volta), venha da API, de um agente pelo MCP ou do agente do chat. A regra é `youtubeSaveOf`
  (`apps/api/src/api-core/transcription/youtube-save.ts`). Enquanto a transcrição não chega, o documento
  diz "Transcrição na fila" (ou "cancelada", "indisponível") e segue como nota.
- **Notícias, resumo de e-mail e resumo do WhatsApp**: quem escreve é um agente. O MCP recusa o texto sem
  títulos `##` (`assertCardBody`, `apps/mcp/src/tools.ts`), e o formato das fichas é o descrito neste documento. A edição por IA (`artifact-edit.md`) mantém a estrutura.

## Formato

```markdown
Uma abertura de um parágrafo.

## Pedem resposta

### Documentos do imposto
De: Marina Costa · 09:12
Faltam o informe do banco e o recibo do aluguel.
Prazo: hoje, 18h

[Responder](https://mail.example.com/t/1)

## Para saber

- **Banco Prisma:** a fatura de novembro fechou.
- [Entrega a caminho](https://loja.example.com/pedido/9): chega na segunda.
```

- **Abertura**: o que vem antes do primeiro título vira o primeiro cartão.
- **Grupo**: cada título do nível mais alto do texto (em geral `##`). Um título sozinho na primeira
  linha é o nome do texto e não conta.
- **Ficha**: dentro de um grupo, cada título do nível seguinte (`###`) é um cartão. Um grupo sem
  subtítulos e sem lista vira um cartão só, com o título dentro (na transcrição, um cartão de texto com
  o título como rótulo do grupo).
- **Linhas**: um grupo que é só uma lista vira um cartão de linhas. `**Negrito:** texto` separa o
  título do apoio; `[texto](endereço): apoio` faz da linha um link. Passou de 5 linhas, as demais ficam
  atrás de "Mostrar todas".
- **Campos da ficha**, uma linha cada, que saem do texto:
  - `De: nome · detalhe`: o remetente, com as iniciais no disco e o detalhe (a hora) em mono;
  - `Prazo: texto`: o prazo, com o relógio. O tom vem do texto: "hoje" e "agora" em âmbar, "atrasado",
    "vencido" e "ontem" em vermelho, o resto apagado;
  - `Fonte:` ou `Fontes: [nome](endereço) · [nome](endereço)`: as etiquetas de fonte. Sem ação na
    ficha, um botão abre a primeira fonte.
- **Ações**: um parágrafo feito só de links (`[Responder](endereço) · [Abrir o anexo](endereço)`) vira
  os botões do pé da ficha. Só a primeira ação da primeira ficha da tela é preenchida.
- **Endereços**: só `http(s)` (e `mailto:` nas ações) vira link; o resto fica como texto.

### Notícias

O grupo é a editoria e vai para dentro de cada ficha, no lugar do rótulo do grupo; a primeira notícia
abre em letra maior, na serifa.

```markdown
## Economia

### Conta de luz fica mais barata em dezembro
A bandeira tarifária passa a verde.

Fontes: [Folha do Vale](https://…) · [Portal Lume](https://…)
```

### WhatsApp

O grupo é o tipo de conversa ("Pedem resposta", "Para saber"). Cada ficha é uma conversa: o `De:` é o
contato ou o grupo, e o último parágrafo só de links vira os botões do pé — o `Abrir no WhatsApp` leva
ao chat com `https://wa.me/<número>`, que abre o app no telefone e o WhatsApp Web no computador. As
mensagens mais importantes viram o corpo da ficha, com `Prazo:` quando alguma delas vence.

Quem escreve é um agente, por iniciativa dele: ele lê as conversas no WhatsApp e chama
`save_whatsapp_summary` pelo MCP. O resumo não nasce solto: entra na "Leitura diária" do dia como
artefato `whatsapp_summary`, e a leitura volta para a fazer (a porta é a mesma das páginas lidas). Ele
tem um por dia; salvar de novo atualiza o mesmo.

```markdown
Três conversas pedem resposta ainda hoje.

## Pedem resposta

### Família
De: Mãe · 09:12
Confirmar quem leva o almoço de domingo.
Prazo: hoje, 12h

[Abrir no WhatsApp](https://wa.me/5511999990001)

## Para saber

- **Condomínio:** a água fecha para manutenção na quinta.
- [Academia](https://wa.me/5511999990003): troca de horário da aula.
```

### Transcrição

É o mesmo documento que a transcrição da Leitura diária monta
(`apps/api/src/features/format-transcription/transcription-document.ts`), com as âncoras de
`docs/markdown-anchors.md`:

```markdown
Fonte: [YouTube](https://www.youtube.com/watch?v=ID) · Canal

## Resumo
- [O sono pesa mais que o treino](#t-190) (03:10): o músculo se refaz dormindo.

## Momentos mais assistidos
- [12:40–13:05](#t-705): o corpo confere se você apareceu na hora de sempre.

## Comentários
O que o público achou.

## Transcrição
{#t-190} [03:10](https://youtu.be/ID?t=190) **Paula:** O músculo se refaz dormindo.
```

- A linha `Fonte:` de um vídeo do YouTube vira o player oficial do YouTube (`youtube.com/embed`; no Android, o
  mesmo iframe num `WebView`), com o canal embaixo.
- Uma lista em que toda linha abre com um intervalo (`12:40–13:05`) ganha a linha do vídeo com cada
  intervalo no lugar. O documento traz só os intervalos, não a curva de audiência.
- O grupo que tem trechos marcados (`{#t-…}`) é a transcrição: fica recolhido atrás de "Ler a
  transcrição". Um link para um trecho (`#t-190`) abre a transcrição e rola até ele.
- Um texto de grupo com mais de 700 caracteres (a descrição do vídeo) abre recolhido.

## Números do topo

Saem do próprio texto, então nunca discordam dele; aparecem quando há pelo menos dois.

| Tipo | Números |
|---|---|
| Resumo de e-mail | total de itens ("e-mails"); itens do primeiro grupo, com o nome dele; quantos vencem hoje, ou quantos têm prazo, ou os itens do segundo grupo |
| Resumo de WhatsApp | total de mensagens; conversas diferentes nos `De:`; itens do primeiro grupo, com o nome dele |
| Notícias | fichas ("assuntos"); fontes diferentes; minutos de leitura (200 palavras por minuto) |
| Transcrição | minutos (até o último trecho marcado); pessoas que falam; partes (linhas da primeira lista) |

## Onde está no código

- Web: `apps/web/src/lib/notes/summary-cards.ts` (a leitura e `summaryCardsTypeOf`, que diz o que é lido
  em fichas), `components/notes/SummaryCards.tsx` e
  `summary-cards.module.css` (a tela), `ArtifactContent.tsx` (quando usar).
- Android: `domain/markdown/SummaryCards.kt` (a leitura, conferida com a fixture `summary-cards`) e
  `ui/documents/SummaryCardsView.kt` (a tela).
- MCP: a descrição do campo `body` em `apps/mcp/src/tools.ts`.

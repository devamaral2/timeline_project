# Extensão do Chrome: Leitura diária

O ícone abre uma aba com o que vai ser guardado da página aberta: o título, o autor, a data, o resumo e as tags,
tudo editável. **Guardar** põe a página, em markdown, na tarefa **Leitura diária** de hoje; se a tarefa do dia ainda
não existe, ela é criada junto, a fazer e marcada para as 18h. Numa guia de vídeo do YouTube, pede a transcrição.

## Instalar

```bash
pnpm --filter @repo/extension run build
```

1. Abra `chrome://extensions` e ligue o **Modo do desenvolvedor**.
2. Clique em **Carregar sem compactação** e escolha a pasta `apps/extension/dist`.
3. A tela de opções abre sozinha. Escreva o endereço do app (o mesmo que você abre no navegador),
   salve e aceite o pedido de permissão do Chrome.
4. Entre no app nesse mesmo navegador, se ainda não entrou.

O `key` do `manifest.json` fixa o id da extensão, e é por ele que o web a reconhece para renovar a sessão
([ADR 0083](../../docs/adr/0083-sessao-endereco-real-e-limites.md)). Se ele mudar, a origem em
`apps/web/src/lib/session/session-guard.ts` muda junto (um teste confere).

Depois de mudar o código, rode o build de novo (ou `pnpm --filter @repo/extension run watch`) e
clique em recarregar no cartão da extensão.

## Produção e desenvolvimento

O navegador do dia a dia fica com a extensão apontada para a produção. Para testar contra uma worktree
ou qualquer outro endereço, abra o navegador de desenvolvimento, de dentro da worktree:

```bash
pnpm extension:dev
```

```bash
pnpm extension:dev https://outra-worktree.braid.local:8443
```

Ele compila a extensão da worktree, copia o `dist` para `~/.local/share/braid-extension-dev/extension`
com o nome marcado "(DEV)" e abre um Chromium com perfil próprio (`--user-data-dir`), sem os cookies nem
o endereço do navegador do dia a dia. Na primeira vez, salve o endereço nas opções e entre no app nessa
janela. O passo a passo e os cuidados estão em
[docs/runbook/transcricao-youtube-producao.md](../../docs/runbook/transcricao-youtube-producao.md), seção 1.3.

## Usar

Clique no ícone da extensão, ou use `Alt+Shift+L`, com a página aberta; `Enter` guarda como está. O ícone mostra
`✓` quando a página foi guardada e `!` quando algo falhou. A aba diz o que aconteceu e leva à tarefa; se ela já foi
fechada, o aviso sai na própria página.

| Página | O que é guardado | Tipo do artefato |
| --- | --- | --- |
| Reportagem, artigo, post | O texto principal em markdown, sem menu, anúncio nem rodapé | `web_page` |
| Página sem texto principal | Só o endereço e a descrição da página | `web_page` |
| Vídeo do YouTube | O texto da transcrição, quando ela chega | `youtube_transcript` |

- **Resumo**: vem da descrição que a página dá de si mesma (no vídeo, do primeiro parágrafo da descrição). Não é
  feito por IA.
- **Tags**: `Enter` ou vírgula acrescenta. As que você já usa aparecem como sugestão.
- **Criar uma tarefa**: nasce uma tarefa a fazer com o conteúdo anexado, com nome, dia e hora e projeto. O
  conteúdo entra na Leitura diária do mesmo jeito. Se só a tarefa falhar, o botão vira "Criar a tarefa" e tenta só ela.
- **Rascunho**: o Chrome fecha a aba quando você clica fora dela. O que foi escrito fica até a página mudar de
  endereço ou a guia fechar, também depois de guardar: guardar de novo atualiza sem desfazer o que você editou.

### Vídeo do YouTube

Numa guia de vídeo do YouTube (`watch?v=`, `youtu.be/`, `shorts/`, `embed/` ou `live/`), a aba mostra o título, o
canal, a data e a descrição, lidos da página do próprio vídeo, e **Guardar e transcrever** manda o pedido para
`POST /api/tasks/transcription-requests`. O pedido entra na fila do serviço local de transcrição, e o documento do vídeo aparece na Leitura diária
com "Transcrição na fila" até o texto chegar. O aviso diz que o vídeo entrou na fila de transcrição e leva
à Leitura diária; o ícone mostra `✓`. Pedir de novo o mesmo vídeo no mesmo dia, enquanto o pedido espera,
devolve o pedido que já existe (o aviso diz "Este vídeo já está na fila"), com as tags e os metadados novos no
artefato. **Atualizar**, na mesma aba, só troca o título, as tags e os metadados: a transcrição fica como está. A transcrição, quando chega, não troca o título, as tags nem os metadados que você deu.

Em outras páginas do YouTube (início, canal, busca, playlist) vale a regra das demais páginas.

Guardar a mesma página de novo no mesmo dia atualiza o artefato dela em vez de criar outro. As tags se somam; com
**Atualizar**, na mesma aba, elas ficam como estão na tela, e a que você tirou sai. Toda página
guardada numa leitura que já existe a devolve para a fazer, mesmo que ela já estivesse concluída.

## Imagens e vídeos

Nada é baixado nem enviado como arquivo: imagens e vídeos entram no markdown como endereços.

- **Imagem**: `![texto alternativo](endereço)`, apontando para o original. O app só busca as
  imagens de um documento quando a pessoa toca em "Mostrar imagens", e sem `Referer`. Abrir um
  documento não avisa o servidor da imagem. Pixels de rastreio e imagens embutidas (`data:`) ficam de fora.
- **Vídeo do YouTube incorporado**: um link sozinho na linha, que vira o player oficial do
  YouTube (`youtube.com/embed`) no web e no Android.
- **Outros vídeos, áudios e molduras**: um link com o nome do que é ("Vídeo", "Áudio", "Vídeo no Vimeo").

Se o site tirar a imagem do ar, ela some do documento: o texto fica, a imagem não.

## Como funciona

- `src/popup/`: a aba. Injeta o leitor na guia, mostra o que foi lido e manda o rascunho ao service worker.
- `src/draft.ts` e `src/drafts.ts`: o que está escrito na aba, o corpo de cada pedido e o rascunho guardado.
- `src/background.ts`: o service worker. Guarda o que a aba mandou, mesmo que ela feche, e dá o aviso.
- `src/save.ts`: o que a aba já guardou é editado por `PATCH /api/artifacts/:id`. Fora isso, a página vai para `POST /api/tasks/daily-reading` e o vídeo, para
  `POST /api/tasks/transcription-requests`; depois, se pedida, a tarefa nasce em `POST /api/tasks`.
- `src/capture/`: lê a página. `video.ts` lê a do vídeo e `metadata.ts` monta o autor, o dia e o resumo. `page.ts` escolhe o que guardar (o Readability, do modo de leitura do
  Firefox, acha o texto principal numa cópia do documento); `markdown.ts` converte para markdown com o
  Turndown e trata imagens, vídeos e links.
- `src/api.ts`: fala com o app em `/api/*`, na origem configurada, com os cookies de sessão que o
  navegador já guarda. Num 401, renova a sessão uma vez em `/api/session/refresh`.
- `src/options/`: a tela de opções, com o endereço do app.

A regra do que acontece com a página (achar ou criar a tarefa do dia, reconhecer a mesma página)
está na API, em `apps/api/src/features/save-daily-reading`.

## Permissões

- `activeTab` e `scripting`: ler a aba em que você clicou, e só ela, só depois do clique.
- `storage`: guardar o endereço do app e, até o navegador fechar, o rascunho da aba.
- Acesso ao endereço do app, pedido quando você o salva nas opções. É ele que deixa a extensão usar
  a sessão aberta.

A extensão não guarda senha nem token e não lê histórico nem outras abas.

## Testes

```bash
pnpm exec vitest run --project extension
```

Os testes cobrem a leitura da página e do vídeo, o cliente da API, os corpos contra o contrato e a criação da tarefa.
A aba e o service worker usam as APIs `chrome.*` e ficam fora deles.

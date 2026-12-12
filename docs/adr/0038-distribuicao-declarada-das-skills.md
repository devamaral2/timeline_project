---
status: accepted
date: 2026-12-08
---

# A distribuição de skills é declarada em arquivo versionado, com padrão por provider e exceção por skill

## Contexto

`.agents/skills` é a única fonte das skills do repositório: nada de cópia nem link versionado em
outro diretório. Cada provider, porém, consome por caminho próprio — o Codex e o Pi descobrem
`.agents/skills` direto, o Claude só lê `.claude/skills`, e o Pi ainda aceita padrões de inclusão e
exclusão no `settings.json` dele. Sem um lugar que diga *quem carrega o quê*, a única forma de
desligar uma skill num provider é mexer no diretório ou no settings daquele provider, e a decisão
não aparece em PR nenhum: some no disco de quem rodou o comando. O CLI de skills (`packages/skills`,
issue #336) precisa de uma declaração que seja fonte de verdade para o `sync` materializar e para
o `doctor` conferir, e que caiba numa revisão.

## Decisão

1. **Um arquivo, versionado no Git:** `.agents/skills.distribution.json`, versão 1, ao lado do
   diretório canônico.
2. **Duas metades e uma precedência.** `defaults` diz o que cada provider carrega por padrão;
   `assignments` guarda só a **exceção** de uma skill num provider, indexada por skill e depois por
   provider. A exceção vence o padrão:

   ```json
   {
     "version": 1,
     "$comment": "Distribuição declarada das skills (ADR 0038). …",
     "defaults": { "claude": true, "codex": true, "pi": true },
     "assignments": { "abrir-app": { "claude": false } }
   }
   ```

   `effective(skill, provider) = assignments[skill]?.[provider] ?? defaults[provider]`, sem outra
   regra: não há "skill ganha" nem "provider ganha", e nenhuma materialização inventa um terceiro
   critério. A distribuição vale para `claude` e `pi`; `defaults.codex` fica no arquivo porque os
   três providers são conhecidos, mas nenhuma exceção é aceita para ele (item 4).
3. **Exceção, não booleano para todo par.** Um comando que devolve a skill ao padrão **apaga** a
   entrada (e a skill, quando sai a última). O diff de um PR mostra a decisão, não um `true`
   repetido para cada skill em cada provider.
4. **Providers conhecidos hoje:** `claude`, `codex` e `pi`, todos com padrão `true` — que é o estado
   do repositório sem o arquivo. A distribuição **só se aplica a `claude` e `pi`**, os dois que têm o
   que materializar (`DISTRIBUTION_PROVIDERS` em `packages/skills/src/distribution.ts`): o `claude`
   ganha links em `.claude/skills`, o `pi` ganha padrões `!<nome>` no settings. O `codex` lê
   `.agents/skills` direto, sem materialização e sem filtro: ele carrega **todas** as skills
   canônicas, então não há decisão por skill a declarar para ele. Um provider novo entra no código
   (`PROVIDERS`/`PROVIDER_DEFAULTS` em `packages/skills/src/distribution.ts`) e numa ADR nova.
5. **A escrita é só `pnpm skills enable|disable <skill> --provider <provider>`.** O comando cria o
   arquivo ausente com os padrões documentados, recusa skill que não existe em `.agents/skills`
   (o inventário do #338), provider desconhecido e `--provider codex` — que carrega tudo e não tem
   distribuição a declarar — com mensagem e saída diferente de zero; quando o comando não muda
   nada, não grava. Não escreve em `settings` de provider nem em `.claude/skills`:
   materializar é o `sync` (#341 para o Claude, #342 para o Pi), e diagnosticar é o `doctor` (#343).
6. **Formatação estável ao criar, preservada ao editar.** Um arquivo novo nasce com JSON indentado
   de dois espaços, chaves de topo em ordem fixa (`version`, `$comment`, `defaults`, `assignments`,
   depois as chaves que não são nossas, em ordem alfabética), skills e providers em ordem alfabética
   e `\n` no fim. Num arquivo que já existe e é JSON válido, a ferramenta edita **no lugar**:
   indentação, ordem das chaves, `$comment` e chaves extras ficam byte a byte como estavam, e só os
   valores de `defaults` e `assignments` são reescritos. Assim o primeiro comando não reformata o
   arquivo de quem o escreveu à mão, reexecutar um comando não mexe em nada, e uma decisão aparece
   como diff na metade que ela mudou.
7. **O contrato mora no próprio arquivo.** O `$comment` de topo diz o que são `defaults` e
   `assignments` e que a exceção vence o padrão, para quem abre o JSON sem passar por esta ADR. O
   porquê fica aqui.

## Por que versionado

A pergunta que abre a issue #336 — "quais skills este provider carrega neste checkout, e por quê" —
tem uma resposta só se a resposta estiver num arquivo que todo clone e toda worktree compartilham.
Versionar dá três coisas que a alternativa não dá: a mudança é revisável num PR (com o `$comment` e
a ordem estável, o diff é a decisão), todos os checkouts respondem igual sem `pnpm install` nem
estado local, e o `sync` deixa de ser um ritual por máquina para ser uma função do arquivo. Estado
local (`~/.pi/agent/settings.json`, `.claude/skills/` e o `.pi/settings.json` do checkout) continua
sendo artefato gerado, fora do Git.

## Alternativas rejeitadas

- **Guardar a decisão no settings de cada provider.** Cada provider tem formato e caminho próprios,
  não há como revisar a distribuição inteira num lugar só, e o `sync` viraria a única testemunha do
  que estava declarado.
- **Gravar um booleano explícito para todo par skill × provider.** Fica redundante com `defaults`,
  obriga a regravar todas as linhas quando o padrão de um provider muda e esconde no meio do ruído
  a única exceção que alguém quis registrar.
- **`disable <skill>` sem `--provider`.** Desligar em todos os providers de uma vez parece economia,
  mas apoia três decisões numa linha só e apaga a diferença entre "não serve ao Claude" e "não serve
  a ninguém"; os dois comandos pedem o provider.
- **JSONC com comentários.** O arquivo é lido por ferramenta; `$comment` documenta sem exigir parser
  tolerante a comentário.

## Consequências

- `defaults` é o lugar onde uma decisão coletiva muda; uma exceção gravada sobrevive à mudança do
  padrão e passa a significar o contrário — é o preço de ter os dois níveis, e o `doctor` (#343)
  mostra a origem de cada estado.
- `enable` de uma skill que já está no padrão não grava entrada e diz que não gravou; não é bug, é a
  precedência em ação.
- O arquivo pode guardar skill que já não existe e provider que este código não conhece: os dois são
  preservados numa gravação, e apontá-los como sobra é do `doctor`, não do `enable`.
- O arquivo não tem caminho de máquina: caminho de skill é descoberto (`.agents/skills/<nome>`), e o
  que o `sync` gera em cada provider é derivado, nunca declarado.

## Materialização e checagem (issues #341–#344)

A decisão acima diz o quê; o que materializa e o que confere ficou definido nas issues seguintes,
e fica registrado aqui para não se perder no código:

- **Claude:** `.claude/skills/<nome>` é link relativo para `.agents/skills/<nome>`, com o manifesto
  `.claude/skills/.skills-sync.json` guardando o destino literal de cada um. O diretório é artefato
  gerado por checkout: ignorado pelo Git, nunca versionado. O `sync` só remove o que ele mesmo criou
  (o link ainda aponta para o destino registrado); entrada desconhecida é preservada e reportada, e
  um link repontado no caminho de uma skill declarada falha a execução em vez de ser destruído.
- **Pi:** cada skill desligada para o `pi` vira um padrão `!<nome>` na chave `skills` de
  `.pi/settings.json`, editado no lugar (o resto do arquivo fica byte a byte como estava). O arquivo
  é **artefato gerado e não versionado**, como `.claude/skills`: a fonte é a distribuição declarada,
  e ignorá-lo no Git é o que evita dois lugares dizendo quem carrega o quê. O universo que o `sync`
  gerencia é só o dos padrões `!<nome>` de skill canônica: glob, caminho e padrão de skill que não
  está no inventário são preservados. Um `+path` que reative uma skill desligada é conflito
  reportado, com saída `1`.
- **Uma fonte canônica:** nenhum dos dois é fonte. `.agents/skills` continua sendo o único lugar
  onde skill se define; os artefatos derivam dele e da declaração, e podem ser refeitos a qualquer
  momento com `pnpm skills sync`.
- **Diagnóstico e gate:** `pnpm skills doctor` lista o que está fora de lugar (skill, `claude`, `pi`,
  `mcp`, `plugins`) e `pnpm skills doctor --check` sai `1` em qualquer achado. É esse modo que
  `pnpm agents:validate` chama — as regras de skill vivem só no motor, o script bash não as repete —
  e que o pipeline local roda no primeiro grupo do gate, depois de `pnpm skills sync`: o gate
  materializa o derivado e confere em seguida, então só falha antes do build o que o `sync` não
  conserta (skill quebrada, conflito, `+path` que reativa). `doctor --check` e `agents:validate`
  chamados sozinhos não reparam drift. Nenhuma das checagens usa rede.
- **`sync` atômico entre providers:** os dois providers são planejados antes da primeira escrita; um
  conflito em qualquer um bloqueia a execução inteira (saída `1`, nada escrito). Falha ao gravar o
  manifesto desfaz os links criados na execução; manifesto que seja link, ou com chave que não seja um
  único componente de caminho, é recusado.

## Por que 0038, e não 0032

A issue #336 pediu "ADR 0032" quando foi escrita, e 0032 era o próximo número livre naquele
momento. Entre o pedido e a redação, `0032-chat-local-do-claude-relatado-pelo-desktop.md` ocupou
o número, e 0033 a 0037 vieram no mesmo intervalo: esta decisão entrou como a próxima ADR livre,
**0038**. O número não muda a decisão — o vínculo com a issue #336 e com os tickets #337–#344 está
no texto e no PR —, e renumerar uma ADR já mesclada quebraria as referências publicadas.

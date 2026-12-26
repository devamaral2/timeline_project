---
status: accepted
date: 2026-12-23
---

# Backup autenticado, conferido, completo e diário

Ticket #552, spec #534. Emenda o [runbook de restauração](../runbook/restaurar-backup.md), o
[deploy](../runbook/deploy-k3s.md) e o [runbook do ai-memory](../runbook/ai-memory-vps.md), e completa o item 6 da
[ADR 0086](./0086-cada-pod-so-fala-com-quem-precisa.md) para o namespace `ai-memory`.

## Contexto

O pacote do backup era cifrado com `openssl enc -aes-256-cbc`, mas sem autenticação: o `.sha256` ao lado detecta uma
mudança acidental, não uma troca feita por quem controla o arquivo. O próprio roteiro de backup não reabria o pacote para
conferir os bancos; o `restore-check.sh` era só manual. O volume do ai-memory ficava fora, e a cópia para fora da VPS,
a retenção e o aviso dependiam de passos manuais.

## Decisão

1. **Encrypt-then-MAC, com uma chave que só quem tem a passphrase calcula.** O `bundle.tar.gz.enc` é cifrado como antes
   (`aes-256-cbc`, `pbkdf2`, 200000 iterações) e ganha `bundle.tar.gz.enc.hmac`, uma linha `braid-hmac-v1 <sal> <hmac>`: o
   HMAC-SHA256 do pacote cifrado inteiro, com uma chave de 32 bytes derivada do **conteúdo da primeira linha** do arquivo da
   passphrase (a mesma que o `-pass file:` da cifra lê) por PBKDF2-SHA512, 200000 iterações e um sal próprio de 8 bytes. É
   outra chave que a da cifra, e testar um palpite de passphrase custa as mesmas iterações. Nem a passphrase nem a chave
   aparecem em argumento de processo (o `openssl ... -macopt hexkey:` as mostraria no `ps`): o `openssl` lê o arquivo, e o HMAC é
   montado em bash (`backup-lib.sh`). A primeira versão desta ADR usava `-macopt key:file:<caminho>`, que assina com o **texto do
   caminho** e não com o arquivo: quem lê o caminho forjava a assinatura. Um teste assina com o caminho e com um palpite e exige a
   recusa.
2. **Recusa antes de decifrar.** Quem abre (`open_package`) copia o pacote para uma pasta só do próprio usuário, confere nessa
   cópia o `.sha256` e a assinatura, e só então chama o `openssl enc -d` na mesma cópia: o que está na pasta de origem (um
   disco de fora) não muda entre a conferência e a decifragem. Os testes põem um `openssl` de registro no caminho e exigem
   **zero** chamadas `enc -d` quando o byte mudou (mesmo com o `.sha256` refeito), quando a assinatura sumiu e quando a
   passphrase é outra.
3. **Sem assinatura, recusa. Não há modo para copias antigas.** Uma cópia de antes da assinatura abre com o `backup.sh` e o
   `restore-check.sh` do histórico do git (o pai do commit que acrescentou esta ADR), conferindo só o `.sha256`; o
   [runbook](../runbook/restaurar-backup.md) diz os comandos. Nenhum caminho do código lê o formato antigo.
4. **O backup só conta como feito depois de aberto e conferido.** No fim, o próprio `backup.sh` assina para um nome
   provisório (`.assinatura`), abre o pacote pelo mesmo `open_package` numa pasta temporária e confere: os arquivos que
   deveriam estar lá, o `agent-files.tar`, o retrato do ai-memory e, com a imagem da API (`node:sqlite`), `PRAGMA
   integrity_check` e as linhas de **cada tabela de cada banco contra as linhas da origem**. A contagem da origem sai da
   mesma transação de leitura que a cópia (`linhas.jsonl`, dentro do pacote), de modo que um app escrevendo ao lado não a
   desmente. Só então a assinatura ganha o nome final (`.hmac`) e o script diz "Backup para copiar". Qualquer falha remove o
   que ele criou, inclusive a pasta, e sai com erro: sem `.hmac` não há backup. O resumo (`sha256`) do arquivo que sai de
   cada pod é tirado no pod e conferido no que chegou, porque o `kubectl exec` pode cortar a saída e terminar bem. O
   `restore-check.sh` faz a mesma conferência de fora e acusa um banco com linhas a menos.
5. **O ai-memory entra pelo retrato do próprio programa e volta pelo `restore` dele.** Um `tar` do volume no ar sairia rasgado
   (SQLite em WAL ao lado de um wiki em git). Com o servidor no ar, o `backup.sh` roda `ai-memory backup` no pod (confirmado com a imagem
   3.5.1: o servidor escreve em `/data`, a imagem tem `sh`, `tar` e `sha256sum`) e leva o `ai-memory.tar.gz`, mais o `raw/`
   (registros das sessões, que o programa não leva) em `ai-memory-raw.tar`. `auth-tokens/` e o Secret não entram. Com o servidor parado, um pod auxiliar com a imagem da API faz
   o mesmo retrato (cópia online do SQLite, wiki, `config.toml`). Na restauração, o `restore-data.sh` aplica o namespace e o
   volume do `ai-memory.yaml`, e roda `ai-memory restore` num auxiliar com a imagem fixada ali: o programa não copia o que o
   git do wiki executaria (`.git/config`, `hooks`) e guarda o `config.toml` do pacote ao lado, sem adotá-lo (um `tar` solto
   poria no volume tudo o que o pacote trouxer). Só num volume vazio; o resumo dos dois arquivos fica gravado em
   `.braid-restore-sha256` e repetir com o mesmo pacote não muda nada. Se o ai-memory nunca foi instalado, o backup avisa e segue.
6. **O auxiliar do ai-memory não tem rede (D4, completa a ADR 0086).** No namespace `braid` o padrão é negar tudo; no
   `ai-memory` só a entrada do ai-memory é restrita, e um pod auxiliar ali nasceria com a rede livre. Antes de criar um,
   `backup.sh` e `restore-data.sh` aplicam a política `auxiliares-sem-rede` (`isolate_memory_helpers`, em `backup-lib.sh`):
   seleciona os rótulos `app: braid-backup` e `app: braid-restore`, nega entrada e saída, e não seleciona o ai-memory. Se a
   política não se aplica, o auxiliar não nasce e o script para. O `kubectl exec` não passa pela rede dos pods. O corpo do pod é
   um só (`helper_pod_yaml`), usado pelo backup e pela restauração: sem root, sem capacidades, raiz só de leitura, sem conta de
   serviço, teto de disco; o `rollback-data.sh` tem cópia própria e fica para quando mexerem nele.
7. **A cópia para fora, a retenção e o aviso são da rotina diária.** O `backup-daily.sh` chama o `backup.sh`; só depois de um
   pacote assinado copia os três arquivos (`enc`, `.sha256`, `.hmac`) para `BACKUP_OFFSITE_DIR` e confere cada um byte a byte
   (`cmp`); uma cópia que falha ou chega diferente é falha, com aviso e resultado escrito. Chama `BACKUP_ALERT_WEBHOOK` quando
   o backup ou a cópia externa falham. O resultado do dia (`ultimo-resultado.txt` e a saída) diz sempre o que está faltando
   configurar: sem destino ou sem aviso o backup local funciona e o resultado diz `nao configurada`/`nao configurado`.
   Configuração em `/opt/braid/backup.env` (`ops/production/backup.env.example`). O `deploy-release.sh` marca o backup do deploy
   com `BACKUP_REASON=deploy`.
8. **Retenção: 7 diários, 4 semanais, 3 mensais.** De cada período (dia, semana ISO e mês, em UTC pelo carimbo) ficam os mais
   recentes que têm backup (como `restic forget --keep-daily 7`: os 7 dias mais recentes *com* backup), e dentro de um dia
   fica o mais novo. Nunca saem o mais novo de todos nem um backup de deploy (`.deploy`) de até 7 dias. **Só entram na conta as
   pastas de carimbo que têm `.hmac`**: cópias de antes da assinatura, pastas que não são de carimbo e qualquer outro arquivo
   não são tocados, e nenhuma cópia existente é apagada por esta mudança. A retenção segura a mesma trava do `backup.sh` (um
   backup de cada vez, porque o do deploy e o diário usam os mesmos pods e arquivos de passagem).
9. **A rotina diária é um timer do systemd** (`braid-backup.timer` → `braid-backup.service`, 03:30 UTC, `Persistent=true`),
   instalado junto com `backup.sh`, `backup-daily.sh` e `backup-lib.sh` em `/opt/braid/bin`.

## Consequências

- Quem tem acesso de escrita à pasta de backups, ou ao disco de fora, não consegue trocar um banco por outro sem a passphrase: a
  assinatura recusa antes de decifrar. O `.sha256` sozinho deixa de ser prova de autenticidade. Quem tem a passphrase assina.
- A passphrase continua sendo uma só para cifrar e assinar (duas chaves, uma origem): perdê-la perde os backups, e guardar
  o arquivo dela fora do pacote continua sendo do dono.
- O `backup.sh` passa a depender de `docker` e de uma imagem da API para a própria conferência (a da release; num servidor
  sem release, a do Deployment ou a que houver no Docker). No primeiro deploy, sem imagem alguma, só o ai-memory pode ter
  banco e o backup avisa que não o abriu.
- A contagem de linhas confere a cópia contra a origem **na hora da cópia**; não confere o que a aplicação gravou depois, e
  os bancos são consistentes cada um, não entre si.
- O backup agora tem o ai-memory no pacote, mas só o que o `ai-memory backup` leva (wiki, banco, `config.toml`) mais o `raw/`:
  `auth-tokens/` (credenciais) e os Secrets ficam de fora e voltam como o runbook do ai-memory diz.
- A cópia externa depende de a pasta montada (rclone, sshfs, disco) estar lá na hora: a rotina exige que o destino já exista
  (`BACKUP_OFFSITE_DIR` é um diretório) e falha, avisando, se não existe. Mas um ponto de montagem que sumiu e deixou a pasta vazia
  no disco da VPS ainda passa por destino; o dono confere que é mesmo o disco de fora (o runbook diz como).

## O que não foi provado

- A restauração no k3s da VPS de verdade e o `ai-memory restore` num volume de verdade foram ensaiados com o programa 3.5.1
  em Docker (`ai-memory restore` com o retrato real) e com `kubectl` de mentira nos testes, não numa restauração de ponta a
  ponta de um cluster novo.
- Que o controlador de NetworkPolicy do k3s da VPS aplique `auxiliares-sem-rede` antes de o `sleep` do auxiliar subir: a
  política é aplicada antes do pod, mas a propagação é assíncrona. O auxiliar não usa a rede, então uma janela curta não
  expõe nada que ele use.

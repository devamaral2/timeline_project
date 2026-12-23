---
status: accepted
date: 2026-12-23
---

# Backup autenticado, conferido, completo e diário

Ticket #552, spec #534. Emenda o [runbook de restauração](../runbook/restaurar-backup.md), o
[deploy](../runbook/deploy-k3s.md) e o [runbook do ai-memory](../runbook/ai-memory-vps.md).

## Contexto

O pacote do backup era cifrado com `openssl enc -aes-256-cbc`, mas sem autenticação: o `.sha256` ao lado detecta uma
mudança acidental, não uma troca feita por quem controla o arquivo. O próprio roteiro de backup não reabria o pacote para
conferir os bancos; o `restore-check.sh` era só manual. O volume do ai-memory ficava fora, e a cópia para fora da VPS,
a retenção e o aviso dependiam de passos manuais.

## Decisão

1. **Encrypt-then-MAC.** O `bundle.tar.gz.enc` é calculado como antes (`aes-256-cbc`, `pbkdf2`, 200000 iterações) e
   depois ganha `bundle.tar.gz.enc.hmac`: HMAC-SHA256 do pacote cifrado inteiro, com a passphrase do backup como chave
   (`openssl dgst -sha256 -mac HMAC -macopt key:file:...`). O `.sha256` continua sendo só o resumo de transporte. Quem
   abre confere o `.sha256` e o HMAC **antes** de chamar o `openssl enc -d`; um byte alterado, mesmo com o `.sha256`
   refeito, recusa na autenticação antes de decifrar.
2. **O backup só conta como feito depois de aberto e conferido.** No fim do `backup.sh`, o próprio roteiro verifica o
   `.sha256` e o HMAC, abre o pacote numa pasta temporária, confere que os arquivos que deveriam estar lá estão, valida os
   `agent-files.tar` e `ai-memory.tar`, e roda a imagem da API da release com `node:sqlite` para `PRAGMA integrity_check` e
   contagem de tabelas e linhas de cada banco. Se algo falhar, remove o pacote e sai com erro, sem imprimir sucesso.
   O `restore-check.sh` faz a mesma conferência (agora também conta linhas e lista `ai-memory.tar`).
3. **O volume do ai-memory entra no pacote** como `backups/<carimbo>/ai-memory.tar`, copiado do `/data` do pod
   `ai-memory` quando ele existe; se o ai-memory nunca foi instalado, o backup avisa e segue. O `restore-data.sh` cria o
   namespace e o `PersistentVolumeClaim` `ai-memory-data` quando o tar existe, grava o volume só se estiver vazio (ou com o
   mesmo pacote, pelo resumo gravado em `.braid-restore-sha256`) e recusa volume com outros dados.
4. **A cópia para fora, a retenção e o aviso são da rotina diária.** O `backup-daily.sh` chama o `backup.sh`, copia os
   três arquivos do pacote (`enc`, `.hmac`, `.sha256`) para `BACKUP_OFFSITE_DIR` quando configurado, aplica a retenção
   (7 diários, 4 semanais e 3 mensais, uma pasta por período; nunca apaga o mais novo nem um backup de deploy marcado com
   `.deploy` há até 7 dias) e chama `BACKUP_ALERT_WEBHOOK` quando o backup ou a cópia externa falham. Configuração em
   `/opt/braid/backup.env` (`ops/production/backup.env.example`); sem destino ou aviso, o backup local funciona e o
   resultado do dia diz `nao configurada`/`nao configurado`. O `deploy-release.sh` marca o backup do deploy com
   `BACKUP_REASON=deploy`.
5. **A rotina diária é um timer do systemd** (`braid-backup.timer` → `braid-backup.service`, 03:30 UTC, `Persistent=true`),
   instalado junto com `/opt/braid/bin/backup-daily.sh`.
6. **Nenhuma cópia existente é apagada por esta mudança.** Pacotes antigos, sem `.hmac`, só podem ser abertos com o
   script antigo do histórico do git; o runbook diz como fazê-lo. A limpeza de pastas antigas do `backup.sh` continua
   aceitando o pacote antigo quando ele é a única cópia, e nas pastas novas confere o HMAC antes de abrir.

## Consequências

- Quem tem acesso de escrita à pasta de backups não consegue mais trocar um banco por outro sem a passphrase: o HMAC
  recusa. O `.sha256` sozinho deixa de ser prova de autenticidade.
- O `backup.sh` passa a depender de `docker` e da imagem `braid-api:<commit do release.env>` para a própria conferência,
  como o `restore-check.sh` já dependia.
- O volume do ai-memory é copiado como arquivo do `/data` (não pelo comando de backup online dele); a consistência do
  backup é a do sistema de arquivos do volume, e o arquivo de memória é um wiki em git e um SQLite que o `ai-memory`
  mantém no `/data`. O dono pode continuar usando o backup online do próprio programa antes de atualizar a versão.
- A retenção conta períodos UTC pelo carimbo do backup e só apaga pastas no formato `YYYYMMDDTHHMMSSZ`; outros arquivos
  na pasta de backups não são tocados.
- Sem `BACKUP_OFFSITE_DIR`, o pacote continua só na VPS; sem `BACKUP_ALERT_WEBHOOK`, a falha aparece no resultado e no
  log do systemd, sem aviso ativo. O runbook lista os dois valores que o dono precisa preencher.

---
status: accepted
date: 2026-12-03
---

# O transcritor atende a produção, as worktrees ou os dois, por escolha

## Contexto

O ADR 0029 faz o serviço atender sempre todos os destinos: a produção (quando o 1Password a configura) e cada worktree
desta máquina. Quem usa o serviço quer escolher onde ele está conectado: só a produção, ou só o trabalho local, sem
desmontar a configuração nem reiniciar a unidade do systemd.

## Decisão

1. **Um modo, com três valores**: `production`, `local` e `both` (padrão, o comportamento do ADR 0029).
2. **A escolha é um arquivo** (`~/.config/braid-transcriber/mode`, ou `TRANSCRIBER_MODE_FILE`) que o serviço relê a cada
   volta de busca. Trocar vale na próxima busca; não há reinício nem sinal.
3. **`pnpm transcriber:mode [production|local|both]`** mostra ou troca o modo. Aceita também `produção`, `worktrees` e
   `ambos`.
4. **Falha segura**: arquivo ausente ou vazio vale `both`; conteúdo inválido vale `both` e é avisado uma vez no log. Em
   `production` o `git worktree list` nem é consultado; em `local` a chave de produção não é usada.
5. O modo não muda a regra de recuo: ele só recua quando um destino de fora da máquina está na lista.

## Alternativas rejeitadas

- **Variável de ambiente** (`TRANSCRIBER_MODE`): exigiria reiniciar o serviço a cada troca, e um pedido em andamento
  seria largado.
- **Duas unidades do systemd** (uma por ambiente): dois processos disputando a mesma placa de vídeo, o que o ADR 0029
  já havia rejeitado.

## Consequências

- Pedidos de um ambiente que o modo exclui ficam na fila dele até o modo voltar a incluí-lo.
- Um pedido já reservado termina e é entregue onde começou, mesmo que o modo mude no meio.

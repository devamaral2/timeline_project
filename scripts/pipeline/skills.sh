#!/usr/bin/env bash
# Materializa o que a distribuicao declara e confere. Os links do Claude e o `skills` do
# `.pi/settings.json` sao artefatos gerados (fora do Git), entao um checkout limpo chega sem eles;
# materializar antes de checar e o que permite o gate falhar so por incoerencia real.
#
# Roda no diretorio atual: o runner chama este script com o clone do commit como cwd, e e esse
# clone (nao a worktree que invocou o pipeline) que precisa ser materializado e conferido.
# O relatorio do `sync` fica no log: um conflito explica por que o passo falhou.
set -euo pipefail

pnpm run --silent skills sync
pnpm run --silent skills doctor --check

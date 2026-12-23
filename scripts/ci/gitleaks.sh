#!/usr/bin/env bash
# Varredura de segredos (#553) com o gitleaks fixado por versao e soma. As regras e excecoes estao no .gitleaks.toml.
#
#   bash scripts/ci/gitleaks.sh pr        commits que o PR acrescenta a main e a arvore do HEAD
#   bash scripts/ci/gitleaks.sh history   o historico inteiro (security-weekly.yml)
#
# O repositorio e publico, e o log do CI tambem: `--redact` sempre. Para atualizar, troque VERSAO e SOMA (a linha
# linux_x64 do gitleaks_<versao>_checksums.txt da release).
set -euo pipefail

VERSAO=8.30.1
SOMA=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb

modo=${1:?uso: gitleaks.sh pr|history}
trabalho=$(mktemp -d)
trap 'rm -rf "$trabalho"' EXIT

curl --proto '=https' --tlsv1.2 -fsSL -o "$trabalho/gitleaks.tar.gz" \
  "https://github.com/gitleaks/gitleaks/releases/download/v${VERSAO}/gitleaks_${VERSAO}_linux_x64.tar.gz"
echo "$SOMA  $trabalho/gitleaks.tar.gz" | sha256sum -c -
tar -xzf "$trabalho/gitleaks.tar.gz" -C "$trabalho" gitleaks
gitleaks="$trabalho/gitleaks"

falhou=0
case "$modo" in
  pr)
    "$gitleaks" git . --redact --no-banner --verbose --log-opts="origin/main..HEAD" || falhou=1
    # A arvore tambem: a leitura por commits nao mostra o que so aparece na resolucao de um merge.
    mkdir "$trabalho/arvore"
    git archive HEAD | tar -x -C "$trabalho/arvore"
    # De dentro da pasta, para os caminhos sairem relativos como as excecoes do .gitleaks.toml os escrevem.
    (cd "$trabalho/arvore" && "$gitleaks" dir . --redact --no-banner --verbose) || falhou=1
    ;;
  history)
    "$gitleaks" git . --redact --no-banner --verbose || falhou=1
    ;;
  *)
    echo "modo desconhecido: $modo" >&2
    exit 2
    ;;
esac
exit "$falhou"

#!/bin/sh
# bateria-braid 2
# Hook `pre-push`: so deixa sair o commit cujo conteudo passou na bateria inteira (`pnpm gate`). A pasta de hooks e uma so
# para todas as worktrees do clone, e install-hook.mjs copia este arquivo para la: ele nao pode depender de nada da pasta que
# empurra, que pode ser de uma branch anterior a bateria. Mudou aqui? Suba o numero acima, senao uma worktree atrasada
# devolve a versao dela.
#
# O git manda uma linha por ref na entrada padrao: `<ref local> <sha local> <ref remota> <sha remoto>`.

receipts="$(git rev-parse --git-common-dir)/braid-gate"
refused=0
old=0
while read -r _ sha ref _; do
  # Apagar uma branch remota (sha local zerado) e empurrar tag nao entregam codigo.
  case "$ref" in refs/heads/*) ;; *) continue ;; esac
  case "$sha" in *[!0]*) ;; *) continue ;; esac
  tree=$(git rev-parse --verify --quiet "$sha^{tree}")
  [ -n "$tree" ] && [ -s "$receipts/$tree/passou.json" ] && continue
  refused=1
  git cat-file -e "$sha:scripts/gate/gate.mjs" 2>/dev/null || old=1
  echo "Push recusado: ${ref#refs/heads/} ($(printf %.12s "$sha")) nao passou na bateria." >&2
done
[ "$refused" = 0 ] && exit 0

if [ "$old" = 1 ]; then
  echo "A branch e anterior a bateria: traga a main (ou, enquanto a main nao tem scripts/gate, a branch da PR 419) e rode a bateria." >&2
fi
cat >&2 <<'FIM'
Rode `pnpm gate` com tudo commitado e a pasta limpa, espere passar e repita o push. Vale para qualquer mudanca, por menor que
seja. Sem como passar, a tarefa nao esta pronta: diga ao usuario o que falta. Pular esta conferencia cabe so ao dono do repo.
FIM
exit 1

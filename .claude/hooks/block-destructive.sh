#!/bin/bash
# PreToolUse (Bash): bloqueia comandos destrutivos antes que o Claude Code os execute.
# Lê só o texto do comando: é proteção contra engano, não sandbox (alias, script,
# variável ou outra expansão do shell passam). Baseado em
# .claude/skills/git-guardrails-claude-code/scripts/block-dangerous-git.sh.

# Falha fechado: comando que não dá para ler não pode ser liberado.
set -o pipefail
INPUT=$(cat)
if ! COMMAND=$(jq -er '.tool_input.command | strings' <<<"$INPUT"); then
  echo "BLOQUEADO: não consegui ler o comando da entrada do hook (o jq está instalado?)." >&2
  exit 2
fi

# As palavras como o shell as entrega: sem aspas nem barras (`git "push"` é um push), e
# espaço ou separador dentro delas virando `_`, para continuarem uma palavra só.
UNQUOTE='{
  out = ""; quote = ""
  for (i = 1; i <= length($0); i++) {
    c = substr($0, i, 1)
    if (quote == "" && (c == "\"" || c == "\047")) { quote = c; continue }
    if (c == quote) { quote = ""; continue }
    if (c == "\\" && quote != "\047") {
      c = substr($0, ++i, 1)
      if (c == " " || c == "\t") c = "_"
    } else if (quote != "" && index(" \t;&|", c)) c = "_"
    out = out c
  }
  print out
}'

# O comando como escrito (o que um `bash -c "..."` aninhado roda) e sem aspas, com linhas
# continuadas juntas, brancos colapsados e as opções globais do git tiradas (`git -C dir push`).
WORD="(\"[^\"]*\"|'[^']*'|[^ \"';&|]+)"
OPTION="(-C|-c|--git-dir|--work-tree|--namespace|--config-env) $WORD|-[pP]|--[a-z-]+(=$WORD)?"
if ! JOINED=$(sed -e ':join' -e '/\\$/{N;s/\\\n/ /;b join' -e '}' <<<"$COMMAND") ||
  ! UNQUOTED=$(awk "$UNQUOTE" <<<"$JOINED") ||
  ! NORMALIZED=$(printf '%s\n' "$JOINED" "$UNQUOTED" |
    tr -s '[:blank:]' ' ' |
    sed -E -e ':option' -e "s/git ($OPTION) /git /" -e 't option' -e 's/sudo //g'); then
  echo "BLOQUEADO: não consegui inspecionar o comando." >&2
  exit 2
fi

ARGS="( [^;&|]*)?"            # outros argumentos do mesmo comando simples
END="( |$|[;&|)\"'])"         # fim de palavra
START="(^|[ ;&|(\"'])"        # início de comando

# Alvos que um `rm -r` nunca deve apagar: raiz, home, pasta atual ou acima, glob puro,
# o .git, os bancos locais (.data, ADR 0024) e a pasta compartilhada do projeto.
RM_TARGET="(/|/\*|~|~/|~/\*|\\\$HOME|\\\$HOME/|\\\$HOME/\*|\\\$\{HOME\}/?|\.|\./|\./\*|\.\.(/\.\.)*/?|\*|([^ ]*/)?\.git(/\*?)?|[^ ]*\.data(/\*?)?|/home(/[^ /]+)?(/\*?)?|/(etc|usr|var|bin|lib|boot|opt|root)(/\*?)?|/mnt/project-files(/\*?)?)"
RECURSIVE="(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)"

PATTERNS=(
  # --- git: reescrever ou apagar história remota ---
  "git push$ARGS (-f|--force)$END"                     # --force-with-lease continua liberado
  "git push$ARGS -[a-eg-zA-Z]*f[a-zA-Z]*$END"           # -uf, -fu
  "git push$ARGS \+[^ ]+"                                # refspec +branch
  "git push$ARGS (-d|--delete|--mirror|--prune)$END"
  "git push$ARGS :[^ ]+"                                 # refspec :branch (apaga)
  "git push$ARGS ([^ :]*:)?(refs/heads/)?(main|master)$END"  # push direto na main
  "git push$ARGS --no-veri[a-z]*$END"                    # pularia a bateria (pre-push, ADR 0088)
  # --- git: descartar trabalho local ---
  "git reset$ARGS --hard"
  "git clean$ARGS (-[a-zA-Z]*f[a-zA-Z]*|--force)$END"
  "git branch$ARGS -[a-zA-Z]*(D|df|fd)[a-zA-Z]*$END"
  "git branch$ARGS (-d|--delete)$ARGS (-f|--force)$END"
  "git branch$ARGS (-f|--force)$ARGS (-d|--delete)$END"
  "git checkout$ARGS \.$END"
  "git stash (clear|drop)"
  "git (filter-branch|filter-repo)"
  "git update-ref$ARGS -d$END"
  "git worktree remove$ARGS (-f|--force)$END"
  # --- arquivos ---
  "${START}rm$ARGS $RECURSIVE$ARGS $RM_TARGET$END"
  "${START}rm$ARGS $RM_TARGET$ARGS $RECURSIVE$END"
  "${START}rm$ARGS [^ ]*\.sqlite[^ ]*$END"               # bancos SQLite (.data/*.sqlite)
  "${START}dropdb "
  # --- docker: volumes guardam o Postgres local ---
  "docker( compose| -compose)?$ARGS down$ARGS (-v|--volumes)$END"
  "docker-compose$ARGS down$ARGS (-v|--volumes)$END"
  "docker volume (rm|prune)"
  "docker (system|container|image) prune"
  # --- GitHub ---
  "gh repo (delete|archive)"
  "gh release delete"
  "gh api$ARGS (-X|--method)( |=)?DELETE"
)

# SQL destrutivo, só quando o comando chama um cliente de banco (um `grep "DROP TABLE"`
# passa). Sem distinção de maiúsculas.
SQL_CLIENT="${START}(sqlite3|psql|mysql|mariadb|turso|libsql)$END"
SQL_PATTERNS=(
  "drop (table|database|schema|view|index|owned)"
  "truncate( table)? [a-z_\"]"
  "delete from [a-z_.\"]+ *($|;|\"|'|\))"            # DELETE sem WHERE
)

block() {
  echo "BLOQUEADO pelo hook de operações destrutivas (.claude/hooks/block-destructive.sh): o comando bate com '$1'. Não tente contornar; peça ao usuário para rodar ele mesmo, se for mesmo necessário." >&2
  exit 2
}

# `git restore ... .` mexe na árvore de trabalho, a não ser que seja só `--staged` (sem -W).
RESTORE_ALL="git restore$ARGS \.$END"
RESTORE_INDEX_ONLY="git restore$ARGS (-S|--staged)$END"
RESTORE_WORKTREE="git restore$ARGS (-[a-zA-Z]*W[a-zA-Z]*|--w[a-z]*)$END"   # --work, --wo: abreviações aceitas pelo git

# Sem pipe: `grep -q` saindo cedo quebraria o pipe e deixaria o comando passar.
for pattern in "${PATTERNS[@]}"; do
  grep -qE -- "$pattern" <<<"$NORMALIZED" && block "$pattern"
done
# Trocar a pasta de hooks também pularia a bateria. No comando inteiro, porque o `NORMALIZED` já
# perdeu o `git -c chave=valor`; ler a configuração (sem valor depois da chave) passa.
HOOKS_PATH="git [^;&|]*core\.hookspath(=|[\"']? +[^ ;&|0-9>])"
grep -qiE -- "$HOOKS_PATH" < <(printf '%s\n' "$JOINED" "$UNQUOTED" | tr -s '[:blank:]' ' ') && block "$HOOKS_PATH"
# A exceção do `--staged` vale por comando simples: `restore --staged . && restore -- .`
# não pode passar.
while IFS= read -r simple; do
  if grep -qE -- "$RESTORE_ALL" <<<"$simple" &&
    { ! grep -qE -- "$RESTORE_INDEX_ONLY" <<<"$simple" ||
      grep -qE -- "$RESTORE_WORKTREE" <<<"$simple"; }; then
    block "$RESTORE_ALL"
  fi
done < <(tr ';&|' '\n\n\n' <<<"$NORMALIZED")
if grep -qE -- "$SQL_CLIENT" <<<"$NORMALIZED"; then
  for pattern in "${SQL_PATTERNS[@]}"; do
    grep -qiE -- "$pattern" <<<"$NORMALIZED" && block "$pattern"
  done
fi

exit 0

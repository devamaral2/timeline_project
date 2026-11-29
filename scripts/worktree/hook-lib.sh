# Helpers dos hooks de worktree (Claude Code e T3 Code). Precisa ser "sourced",
# depois do lib.sh.

# Marca deixada por uma worktree recem-criada: quem a criou, ou o proximo agente
# nela, abre o app ja logado e apaga o arquivo (AGENTS.md e
# claude-hook-session-start.sh).
OPEN_APP_MARKER=".agents/runtime/abrir-app-pendente"

# Deixa a marca na worktree da pasta atual.
mark_open_app_pending() {
  mkdir -p "$(dirname "$OPEN_APP_MARKER")"
  : >"$OPEN_APP_MARKER"
}

# Quem chama um hook pode entregar um ambiente reduzido (o app desktop do Claude
# so passa PATH e variaveis CLAUDE*): completa o PATH e busca o acesso ao
# 1Password no arquivo que a sessao grafica usa. So essas duas variaveis saem de
# la; nada e impresso.
load_hook_environment() {
  command -v pnpm >/dev/null 2>&1 || export PATH="$HOME/.local/share/mise/shims:$PATH"
  local file="${BRAID_OP_ENV_FILE:-$HOME/.config/uwsm/env.d/90-secrets}" var value
  for var in OP_SERVICE_ACCOUNT_TOKEN OP_ENVIRONMENT_ID; do
    if [ -z "${!var:-}" ] && [ -r "$file" ]; then
      # shellcheck source=/dev/null
      value="$(set +eu; . "$file" >/dev/null 2>&1; printf '%s' "${!var}")"
      [ -z "$value" ] || export "$var=$value"
    fi
    if [ -z "${!var:-}" ]; then
      echo "$var ausente: defina no ambiente ou em $file (BRAID_OP_ENV_FILE troca o arquivo)." >&2
      return 1
    fi
  done
}

# Pasta dos logs e da trava, comum a todas as worktrees do repo.
hook_log_dir() {
  local dir
  dir="$(git rev-parse --path-format=absolute --git-common-dir)/braid-hooks"
  mkdir -p "$dir"
  printf '%s' "$dir"
}

# Uma preparacao por vez: em paralelo, disputariam portas, Caddyfile e
# /etc/hosts. A trava fica no fd 9; todo comando que possa deixar processo em
# segundo plano precisa rodar com `9>&-`, senao ela nunca e solta.
acquire_provision_lock() {
  exec 9>"$(hook_log_dir)/lock"
  flock -w 600 9 || { echo "Outra preparacao de worktree segura a trava ha mais de 10 minutos." >&2; return 1; }
}

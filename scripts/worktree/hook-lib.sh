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
# 1Password no arquivo que a sessao grafica usa. So os pares de acesso saem de
# la (o antigo, sem prefixo, e um por servico: AUTH_, WORKER_, ...); o que ja
# esta no ambiente vence; nada e impresso. Basta um par completo: o carregador
# diz depois o que faltar.
load_hook_environment() {
  command -v pnpm >/dev/null 2>&1 || export PATH="$HOME/.local/share/mise/shims:$PATH"
  local file="${BRAID_OP_ENV_FILE:-$HOME/.config/uwsm/env.d/90-secrets}" var value prefix token id
  local access='^([A-Z][A-Z0-9]*_)?OP_(SERVICE_ACCOUNT_TOKEN|ENVIRONMENT_ID)$'
  if [ -r "$file" ]; then
    # shellcheck source=/dev/null
    for var in $(set +eu; . "$file" >/dev/null 2>&1; compgen -v | grep -E "$access"); do
      [ -z "${!var:-}" ] || continue
      # shellcheck source=/dev/null
      value="$(set +eu; . "$file" >/dev/null 2>&1; printf '%s' "${!var}")"
      [ -z "$value" ] || export "$var=$value"
    done
  fi
  for var in $(compgen -v | grep -E "$access"); do
    prefix="${var%OP_*}"
    token="${prefix}OP_SERVICE_ACCOUNT_TOKEN"
    id="${prefix}OP_ENVIRONMENT_ID"
    if [ -n "${!token:-}" ] && [ -n "${!id:-}" ]; then
      export "${token?}" "${id?}"
      return 0
    fi
  done
  echo "Nenhum par de acesso ao 1Password: defina AUTH_OP_SERVICE_ACCOUNT_TOKEN, AUTH_OP_ENVIRONMENT_ID, WORKER_OP_SERVICE_ACCOUNT_TOKEN e WORKER_OP_ENVIRONMENT_ID (ou, na transicao, OP_SERVICE_ACCOUNT_TOKEN e OP_ENVIRONMENT_ID) no ambiente ou em $file (BRAID_OP_ENV_FILE troca o arquivo)." >&2
  return 1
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

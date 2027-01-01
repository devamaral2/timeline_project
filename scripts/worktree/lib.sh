# Helpers compartilhados pelos scripts de worktree. Precisa ser "sourced",
# não executado diretamente.

# O MCP de toda worktree escuta nesta faixa de portas. A primeira porta e a da principal, o padrao dos apps.
MCP_PORT_FIRST=3900
MCP_PORT_LAST=3999

mcp_port_in_range() {
  [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge "$MCP_PORT_FIRST" ] && [ "$1" -le "$MCP_PORT_LAST" ]
}

# Porta livre e nao reservada para o MCP de uma worktree secundaria (nunca a da principal).
find_mcp_port() {
  local port
  port="$(find_unreserved_port $((MCP_PORT_FIRST + 1)))"
  if ! mcp_port_in_range "$port"; then
    echo "Sem porta livre para o MCP entre $((MCP_PORT_FIRST + 1)) e ${MCP_PORT_LAST}; remova worktrees que nao usa." >&2
    return 1
  fi
  printf '%s' "$port"
}

# O box do coder (apps/agent-box) de toda worktree escuta nesta faixa. A primeira porta e a da principal.
AGENT_BOX_PORT_FIRST=3800
AGENT_BOX_PORT_LAST=3899

agent_box_port_in_range() {
  [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge "$AGENT_BOX_PORT_FIRST" ] && [ "$1" -le "$AGENT_BOX_PORT_LAST" ]
}

# Porta livre e nao reservada para o box de uma worktree secundaria (nunca a da principal).
find_agent_box_port() {
  local port
  port="$(find_unreserved_port $((AGENT_BOX_PORT_FIRST + 1)))"
  if ! agent_box_port_in_range "$port"; then
    echo "Sem porta livre para o box do coder entre $((AGENT_BOX_PORT_FIRST + 1)) e ${AGENT_BOX_PORT_LAST}; remova worktrees que nao usa." >&2
    return 1
  fi
  printf '%s' "$port"
}

# A porta interna do auth (ADR 0061, so em 127.0.0.1) de toda worktree fica nesta faixa. A primeira porta e a da principal.
AUTH_INTERNAL_PORT_FIRST=3700
AUTH_INTERNAL_PORT_LAST=3799

auth_internal_port_in_range() {
  [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge "$AUTH_INTERNAL_PORT_FIRST" ] && [ "$1" -le "$AUTH_INTERNAL_PORT_LAST" ]
}

# Porta livre e nao reservada para a porta interna do auth de uma worktree secundaria (nunca a da principal).
find_auth_internal_port() {
  local port
  port="$(find_unreserved_port $((AUTH_INTERNAL_PORT_FIRST + 1)))"
  if ! auth_internal_port_in_range "$port"; then
    echo "Sem porta livre para a porta interna do auth entre $((AUTH_INTERNAL_PORT_FIRST + 1)) e ${AUTH_INTERNAL_PORT_LAST}; remova worktrees que nao usa." >&2
    return 1
  fi
  printf '%s' "$port"
}

# Grava KEY=value num arquivo de env, trocando a linha que ja houver.
set_env_var() {
  local file="$1" key="$2" value="$3" tmp
  tmp="$(mktemp "${file}.XXXXXX")"
  { [ -f "$file" ] && grep -v -E "^${key}=" "$file" || true; } > "$tmp"
  printf '%s=%s\n' "$key" "$value" >> "$tmp"
  mv "$tmp" "$file"
}

# Tira a variavel `key` do arquivo de ambiente (sem erro se ela nao esta la nem o arquivo existe).
drop_env_var() {
  local file="$1" key="$2" tmp
  [ -f "$file" ] || return 0
  grep -q -E "^${key}=" "$file" || return 0
  tmp="$(mktemp "${file}.XXXXXX")"
  { grep -v -E "^${key}=" "$file" || true; } > "$tmp"
  mv "$tmp" "$file"
}

# Raiz do checkout git atual (a worktree onde o script foi chamado).
worktree_root() {
  git rev-parse --show-toplevel
}

# Caminho da worktree principal do repo (a primeira listada por
# `git worktree list`, que é sempre o checkout original, não um worktree
# secundário criado com `git worktree add`).
main_worktree_root() {
  # Le a lista inteira: sair no primeiro casamento mata o `git` com SIGPIPE (141) quando ha muitas worktrees.
  git worktree list --porcelain | awk '/^worktree / && !found {print $2; found = 1}'
}

# Slug da worktree atual. Usado no dominio <slug>.braid.local e gravado como WORKTREE_SLUG no .env.local.
worktree_slug() {
  slug_of_worktree "$(worktree_root)"
}

# O nome de uma worktree secundaria: o WORKTREE_SLUG do .env.local dela, que a renomeia sem mover a pasta (o T3 Code e as
# sessoes dos agentes guardam o caminho), ou o nome do diretorio quando ela ainda nao tem um.
slug_of_worktree() {
  local slug
  slug="$(slugify "$(read_env_var "$1/.env.local" WORKTREE_SLUG)")"
  printf '%s' "${slug:-$(slugify "$(basename "$1")")}"
}

# Slug minúsculo/hífen de um nome qualquer (ex.: nome de diretório).
slugify() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9' '-' | sed 's/-\+/-/g; s/^-//; s/-$//'
}

# Primeira porta livre em 127.0.0.1 a partir de $1.
find_free_port() {
  node "$(dirname "${BASH_SOURCE[0]}")/find-free-port.mjs" "$1"
}

# Lê uma variável de um arquivo de env no formato KEY=value (sem exportar).
read_env_var() {
  local file="$1" key="$2"
  [ -f "$file" ] || return 0
  { grep -m1 -E "^${key}=" "$file" || true; } | sed -E "s/^${key}=//"
}

# Slugs de todas as worktrees, na mesma regra do caddy.sh: "main" para a
# principal, `slug_of_worktree` (e sufixo -N se repetir) para as demais.
worktree_slugs() {
  local main path base slug n
  local -A seen=()
  main="$(main_worktree_root)"
  while read -r path; do
    [ -d "$path" ] || continue
    if [ "$path" = "$main" ]; then base="main"; else base="$(slug_of_worktree "$path")"; fi
    slug="$base"; n=1
    while [ -n "${seen[$slug]:-}" ]; do n=$((n + 1)); slug="${base}-${n}"; done
    seen[$slug]=1
    printf '%s\n' "$slug"
  done < <(git worktree list --porcelain | awk '/^worktree /{sub(/^worktree /, ""); print}')
}

# Portas (web/api/auth) ja reservadas nos .env.local das outras worktrees,
# uma por linha — para nao reaproveitar porta de worktree que esta parada.
reserved_ports() {
  local path
  while read -r path; do
    for key in WEB_PORT API_PORT AUTH_PORT AUTH_INTERNAL_PORT MCP_PORT AGENT_BOX_PORT; do
      read_env_var "$path/.env.local" "$key"
    done
  done < <(git worktree list --porcelain | awk '/^worktree /{sub(/^worktree /, ""); print}')
}

# Primeira porta livre a partir de $1 que tambem nao esteja reservada por outra
# worktree (le a lista de portas reservadas de $RESERVED_PORTS, separada por espaco).
find_unreserved_port() {
  local port="$1"
  while :; do
    port="$(find_free_port "$port")"
    case " ${RESERVED_PORTS:-} " in
      *" $port "*) port=$((port + 1)) ;;
      *) printf '%s' "$port"; return ;;
    esac
  done
}

# Certificado raiz da CA local do Caddy (a que assina https://<slug>.braid.local).
caddy_root_cert() {
  printf '%s' "${XDG_DATA_HOME:-$HOME/.local/share}/caddy/pki/authorities/local/root.crt"
}

# Preenche OWN_SCOPE com o prefixo que poe um comando numa unidade propria do systemd (`<nome>-<pid>.scope`), em
# `braid-dev.slice`. Quem chama os scripts (o T3 Code, por exemplo) roda cada sessao numa unidade e, ao encerra-la, mata tudo
# o que nasceu ali: `setsid` e `nohup` nao tiram o processo dela. `--scope` herda o ambiente e mantem o PID, sem por segredo
# na linha de comando. O teto de memoria de um app vai aqui; o de todos somados, no slice (scripts/gate/agents-limit.sh).
# Sem o systemd do usuario (conteiner, CI), OWN_SCOPE fica vazio e o comando roda como antes.
own_scope() {
  OWN_SCOPE=()
  # Um hook pode vir com o ambiente reduzido, sem o endereco do systemd do usuario.
  if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/$(id -u)" ]; then
    XDG_RUNTIME_DIR="/run/user/$(id -u)"
    export XDG_RUNTIME_DIR
  fi
  if systemd-run --user --scope --collect --quiet true </dev/null >/dev/null 2>&1; then
    OWN_SCOPE=(systemd-run --user --scope --collect --quiet "--unit=$1-$$" --slice=braid-dev.slice
      "--property=MemoryMax=${BRAID_DEV_MEMORY:-4G}" --property=MemorySwapMax=0)
  fi
}

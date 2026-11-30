#!/usr/bin/env bash
# Da a este checkout a propria chave do transcritor (ADR 0029). Idempotente.
#
# O servico local de transcricao (apps/transcriber) descobre sozinho os checkouts
# desta maquina que tem .agents/runtime/transcriber-key.json e busca pedidos no
# Auth local de cada um. A chave vale so no banco local do checkout, descartavel:
# e a excecao a regra de segredo so no 1Password, e nunca serve em producao.
#
# Uso: pnpm worktree:transcriber-key [email]   (padrao: admin@admin.com; o
#      transcritor so ve os pedidos dessa conta). O provisionamento ja o roda.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"

cd "$(worktree_root)"
EMAIL="${1:-admin@admin.com}"
KEY_FILE=".agents/runtime/transcriber-key.json"
AUTH_DB="${AUTH_DATABASE_PATH:-.data/auth.sqlite}"

if [ ! -f "$AUTH_DB" ]; then
  echo "Sem o banco do Auth ($AUTH_DB); rode as migrations antes (pnpm worktree:provision)." >&2
  exit 1
fi

# A chave guardada ainda vale: existe no banco, nao foi revogada e e dessa conta.
key_is_current() {
  [ -f "$KEY_FILE" ] || return 1
  node -e 'const { readFileSync } = process.getBuiltinModule("node:fs");
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    let keyId;
    try { keyId = JSON.parse(readFileSync(process.argv[1], "utf8")).keyId; } catch { process.exit(1); }
    const db = new DatabaseSync(process.argv[2], { readOnly: true });
    const row = db.prepare("SELECT 1 FROM device_keys k JOIN users u ON u.id = k.user_id WHERE k.id = ? AND u.email = ? AND k.revoked_at IS NULL").get(String(keyId), process.argv[3]);
    process.exit(row ? 0 : 1);' "$KEY_FILE" "$AUTH_DB" "$EMAIL"
}

if key_is_current; then
  echo "Chave do transcritor ja existe para ${EMAIL}."
  exit 0
fi

# A saida da CLI traz a chave: fica numa variavel e nunca vai para o log. Sem `--`: o pnpm o repassaria a CLI.
ISSUED="$(pnpm --silent --filter @repo/auth run device-key issue --email "$EMAIL" --label "transcritor local")"
mkdir -p "$(dirname "$KEY_FILE")"
ISSUED="$ISSUED" node -e 'const { writeFileSync, renameSync } = process.getBuiltinModule("node:fs");
  const field = (name) => new RegExp(`^${name}=(.+)$`, "m").exec(process.env.ISSUED)?.[1];
  const keyId = field("keyId"), key = field("key");
  if (!keyId || !key) { console.error("A CLI da chave nao devolveu keyId e key."); process.exit(1); }
  const temporary = `${process.argv[1]}.${process.pid}`;
  writeFileSync(temporary, JSON.stringify({ keyId, key }) + "\n", { mode: 0o600 });
  renameSync(temporary, process.argv[1]);' "$KEY_FILE"
echo "Chave do transcritor criada para ${EMAIL} em ${KEY_FILE}."

#!/usr/bin/env bash
# Encerra a aplicacao de desenvolvimento (web, api, auth, mcp e o worker) desta worktree.
#
# Uso: bash scripts/worktree/stop-dev.sh
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec node "$SCRIPT_DIR/dev-processes.mjs" stop "$SCRIPT_DIR/../.."

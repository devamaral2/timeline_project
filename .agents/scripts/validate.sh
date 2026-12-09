#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

required_files=(
  .agents/README.md
  .agents/manifest.yaml
  .agents/adapters/README.md
  .agents/mcp/examples/server.example.yaml
  .agents/plugins/manifest.yaml
  .agents/hooks/events.yaml
  .agents/scripts/ai-memory-hook.sh
  .agents/browser/runner.mjs
  .agents/browser/Dockerfile
  .agents/environments/local/compose.yaml
)

for file in "${required_files[@]}"; do
  [[ -f "$file" ]] || { echo "missing required file: $file" >&2; exit 1; }
done

bash -n .agents/scripts/*.sh
node --check .agents/browser/runner.mjs

# As regras de skill — o contrato de cada skill, a distribuição declarada e os artefatos
# que ela materializa (.claude/skills, .pi/settings.json) —, mais os catálogos de MCP e
# plugins, vivem no motor (`packages/skills`). Aqui só se delega: o modo `--check` sai 1
# em qualquer achado e imprime a linha acionável de cada um.
pnpm run --silent skills doctor --check

python3 - <<'PY'
import pathlib
import yaml

root = pathlib.Path('.')
assert not (root / '.ia').exists(), 'legacy .ia directory must not exist'
manifest = yaml.safe_load((root / '.agents/manifest.yaml').read_text())
assert manifest['schemaVersion'] == 2
assert manifest['sourceOfTruth'] == '.agents'
assert set(manifest['components']) == {
    'skills', 'hooks', 'mcp', 'plugins', 'browser', 'environments',
    'adapters', 'worktrees', 'scripts', 'docs'
}

plugins = yaml.safe_load((root / '.agents/plugins/manifest.yaml').read_text())
assert set(plugins['plugins']) == {'linear', 'gmail', 'github', 'ai-memory'}

events = yaml.safe_load((root / '.agents/hooks/events.yaml').read_text())
assert set(events['events']) == {
    'session-start', 'user-prompt-submit', 'pre-tool-use', 'post-tool-use',
    'pre-compact', 'stop', 'session-end'
}
PY

if command -v docker >/dev/null 2>&1; then
  docker compose --env-file .agents/environments/local/.env.example \
    -f .agents/environments/local/compose.yaml --profile ia-staging config --quiet
fi

# Regra do Git, não da skill: `.claude/skills` é artefato gerado por `pnpm skills sync`
# (ADR 0038) e não pode entrar versionado. O conteúdo dele (links e manifesto) é o motor
# que confere, acima.
if [[ -d .claude/skills ]]; then
  if [[ -n "$(git ls-files -- .claude/skills)" ]]; then
    echo ".claude/skills é gerado por pnpm skills sync: não versione esse diretório" >&2
    exit 1
  fi
  git check-ignore -q .claude/skills/ || {
    echo ".claude/skills precisa continuar ignorado pelo Git (ver .gitignore)" >&2
    exit 1
  }
fi

git diff --check
echo "IA infrastructure validation passed"

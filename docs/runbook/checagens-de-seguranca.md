# Checagens de segurança antes do merge

O que o GitHub confere sem rodar teste nenhum do app. As regras próprias têm teste em `scripts/ci/`, que roda no
`pnpm run ops:test` (e, com ele, no pipeline local).

| Checagem | Onde | Reprova quando | Rodar na máquina |
|---|---|---|---|
| Segredos | `ci.yml` job `secrets`; histórico em `security-weekly.yml` | o gitleaks acha um segredo nos commits do PR ou na árvore | `bash scripts/ci/gitleaks.sh pr` |
| Migrations | `ci.yml` job `migrations` | uma migration que já está na `main` foi alterada, apagada ou renomeada | `node scripts/ci/migrations.mjs` |
| Auditoria | `ci.yml` job `dependencies`; semanal em `security-weekly.yml` | falha alta ou crítica sem exceção | `pnpm audit --audit-level high` |
| Licenças | `ci.yml` job `dependencies` | pacote com licença fora da lista | `pnpm licenses list --json \| node scripts/ci/licenses.mjs` |
| CodeQL | `codeql.yml` (PR, `main`, semanal) | alerta novo de severidade alta (aba Security) | — |

Os três primeiros jobs de `ci.yml` só rodam em pull request: o disparo manual do `deploy-production.yml` não para por um
aviso publicado depois do merge. Fora dele, `validate` aceita que fiquem `skipped`.

## Quando ficar vermelho

- **Segredo de verdade**: troque o segredo primeiro. Apagar o commit não basta, o repositório é público.
- **Falso positivo do gitleaks**: uma exceção no `.gitleaks.toml` que junte o caminho **e** a forma do valor
  (`condition = "AND"`) e tenha `targetRules`. Sem `targetRules` a exceção vale para o arquivo inteiro, mesmo com `AND`.
  Nunca uma pasta de testes inteira. Para um valor novo de teste, prefira um que diga que é de teste
  (`sk-sentinel-…`, `Senha-…`), que já passa.
- **Migration**: desfaça a mudança no arquivo publicado e crie uma migration nova.
- **Auditoria**: atualize o pacote. Exceção (`audit.ignore` no `pnpm-workspace.yaml`) só para o que não chega à produção
  nem roda exposto, com a data e o motivo na linha de cima.
- **Versão nova demais** (`minimumReleaseAge`, 7 dias): espere. Uma correção grave que não possa esperar entra em
  `minimumReleaseAgeExclude`, com o motivo e a data. O pipeline local e as imagens instalam com a mesma regra.
- **Licença**: exceção por pacote e licença em `scripts/ci/licenses.mjs`, com motivo e data.
- **CodeQL**: corrija, ou descarte o alerta na aba Security com o motivo (falso positivo), que fica registrado. O código de
  teste não é analisado (`.github/codeql/codeql-config.yml`).

## Versões fixadas

Actions vão por SHA com a versão no comentário (`gh api repos/<dono>/<repo>/commits/<tag> --jq .sha`), imagens por
digest (`docker buildx imagetools inspect <imagem> --format '{{.Manifest.Digest}}'`), o gitleaks por versão e soma
(`scripts/ci/gitleaks.sh`) e cada skill por commit (`skills-lock.json`). O Dependabot atualiza pacotes, actions, imagens
e o Android, com os mesmos 7 dias de espera. Ele **não** atualiza a `docker://` do PR Agent, o `# syntax=` dos
Dockerfiles, o gitleaks nem a imagem do ai-memory.

## Limites

- O Kotlin do Android fica fora do CodeQL: ele só é lido compilando o app com Gradle, o que ainda não se justificou.
- CODEOWNERS só obriga revisão quando o ruleset da `main` liga "require code owner review", e uma checagem vermelha só
  segura o merge quando o ruleset exige `validate`. Os dois são configuração do dono no GitHub.

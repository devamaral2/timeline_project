# Infraestrutura compartilhada de IA

`.agents/` é a fonte canônica versionada para os artefatos que podem ser
compartilhados entre agentes, o checkout local e a VPS.

## O que entra aqui

- contratos e skills próprios do repositório;
- hooks portáveis, sem caminhos absolutos ou segredos;
- exemplos sanitizados de MCPs e plugins;
- scripts de validação e diagnóstico;
- o runner de navegador headless usado em smoke tests.

A documentação do projeto — inclusive a desta camada — fica em
[`docs/`](../docs/), com os runbooks em [`docs/runbook/`](../docs/runbook/).

## O que não entra aqui

Tokens, cookies, perfis de navegador, chaves SSH, arquivos `.env`, bancos,
volumes, caches, logs, worktrees ativas e artefatos de execução ficam fora do
Git. O `.gitignore` reserva `.agents/local/`, `.agents/runtime/` e afins para
esses dados, mas eles não devem ser usados como armazenamento permanente.

## Descoberta e precedência

1. Leia [`manifest.yaml`](./manifest.yaml) para saber quais componentes fazem
   parte do contrato.
2. `skills/` é a única fonte: o Codex e o Pi descobrem as skills ali direto; o
   Claude lê `.claude/skills/`, artefato gerado por `pnpm skills sync` com links
   para `skills/`. Os demais componentes são carregados explicitamente ou servem
   só como documentação.
3. Valores locais são injetados por ambiente ou pelo 1Password.
4. Uma definição local não substitui silenciosamente um componente canônico.

## Distribuição de skills

Quem carrega cada skill em cada provider é declarado em
`.agents/skills.distribution.json` (ADR 0038): `defaults` por provider e `assignments`
com só a exceção. O arquivo ausente equivale a todos os providers com tudo ligado, e
nasce no primeiro `enable|disable` — é versionado, então a decisão aparece no PR.

```bash
pnpm skills list                                    # inventário de skills/
pnpm skills context --provider pi                   # o conjunto efetivo e o porquê de cada oculta
pnpm skills enable|disable <skill> --provider <p>    # muda a distribuição (versionada)
pnpm skills sync                                    # materializa: .claude/skills e .pi/settings.json
pnpm skills doctor [--check]                        # diagnostica; --check sai 1 em qualquer achado
```

`<p>` em `enable|disable` é `claude` ou `pi`: são eles que têm o que materializar. O
`codex` lê `.agents/skills` direto e carrega todas as skills canônicas, então o comando
recusa `--provider codex` em vez de gravar uma exceção que ninguém consome.

- `.claude/skills/` é gerado e ignorado pelo Git; não crie skill nem cópia ali à
  mão, e nunca versione o diretório.
- `.pi/settings.json` é gerado pelo `sync` e **não é versionado**, como `.claude/skills/`:
  guarda os padrões `!<nome>` do Pi e é recriado a partir da distribuição declarada a
  qualquer momento. Não versione o arquivo.
- Nenhuma checagem usa rede.

## Convenções

- nomes de componentes e arquivos em `kebab-case`;
- exemplos terminam em `.example.*` e nunca contêm valores reais;
- mudanças incompatíveis incrementam `schemaVersion` no manifesto;
- valide tudo com `pnpm agents:validate` (as regras de skill vêm de
  `pnpm skills doctor --check`, que o script chama);

## Componentes

- [`skills/`](./skills/) — skills próprias deste repositório;
- [`hooks/`](./hooks/) — eventos e wrappers de ciclo de vida;
- [`mcp/`](./mcp/) — contratos e exemplos de servidores MCP;
- [`plugins/`](./plugins/) — integrações e permissões mínimas;
- [`browser/`](./browser/) — runner Playwright efêmero para smoke tests;
- [`environments/`](./environments/) — ambientes locais de apoio;
- [`adapters/`](./adapters/) — como cada agente consome este contrato;
- [`scripts/`](./scripts/) — automação segura e idempotente.

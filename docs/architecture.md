# Arquitetura da infraestrutura compartilhada de IA

> Decisão da RAF-110 revisada para a integração local: `.agents/` é a fonte
> canônica e o caminho de descoberta do Codex.

## Objetivo

Manter uma única fonte versionada para os artefatos que ensinam, conectam e
validam os agentes neste repositório. Codex e outros agentes consomem o mesmo
contrato local sem copiar credenciais, estado ou regras.

## Regra de propriedade

| Camada | Fonte de verdade | Pode entrar no Git? | Exemplos |
| --- | --- | --- | --- |
| Contrato compartilhado | `.agents/` no repositório | Sim | skills, hooks, manifestos MCP, plugins e scripts |
| Descoberta do Codex | `.agents/skills/` | Sim | `SKILL.md` e `agents/openai.yaml` por skill |
| Distribuição declarada | `.agents/skills.distribution.json` | Sim | padrão por provider e exceção por skill |
| Artefato gerado | `.claude/skills/` e `.pi/settings.json` | Não | links e padrões `!<nome>` criados por `pnpm skills sync` |
| Runtime local | diretórios ignorados do checkout | Não | caches, sessões, worktrees ativas, logs, perfis e artefatos |
| Segredo | ambiente/gerenciador externo | Não | tokens, cookies, chaves, senhas e URLs privadas |

`.agents/skills` é a implementação canônica. Não há link, cópia ou diretório
paralelo **versionado** para skills: os links de `.claude/skills` são artefato
local, apontam para `.agents/skills` e são recriados pelo `sync`.

## Estrutura canônica

```text
.agents/
├── README.md
├── manifest.yaml
├── skills/                    # implementação das skills do projeto
├── hooks/                     # eventos e contratos de ciclo de vida
├── mcp/                       # contratos e exemplos sanitizados
├── plugins/                   # permissões e exemplos de integrações
├── browser/                   # runner local descartável do Playwright
├── environments/local/        # dependências efêmeras locais
├── adapters/                  # limites dos loaders, sem estado privado
└── scripts/                   # validação e hooks executáveis
```

A implementação operacional e os contratos vivem em `.agents/`. A documentação,
inclusive a desta camada, vive em `docs/` na raiz, com os runbooks em
`docs/runbook/`. As worktrees são criadas por `scripts/worktree/`
(`pnpm worktree:new`).

## Contratos e precedência

1. O repositório define o contrato em `.agents/`.
2. O Codex descobre diretamente `.agents/skills/*/SKILL.md` e seus metadados.
3. Configuração local pode fornecer somente caminhos, permissões e valores de
   ambiente; não pode substituir silenciosamente skills ou hooks canônicos.
4. Segredos e estado nunca são resolvidos de arquivos versionados.
5. `pnpm skills sync` é idempotente e recusa sobrescrever uma instalação que não
   seja um link conhecido: ele só remove o que ele mesmo criou (o destino de cada
   link fica no manifesto) e preserva e reporta qualquer entrada desconhecida.

Conflito entre uma definição local e a canônica é erro explícito.

## Distribuição de skills e artefatos gerados

`.agents/skills.distribution.json` (versão 1, ADR 0038) declara quem carrega o quê:
`defaults` é o padrão de cada provider (`claude`, `codex`, `pi`) e `assignments`
guarda **só a exceção** de uma skill num provider; a exceção vence o padrão
(`effective(skill, provider) = assignments[skill]?.[provider] ?? defaults[provider]`).
O arquivo é versionado: mudar o conjunto é uma linha revisável num PR, não um
estado escondido no disco.

A distribuição vale para `claude` e `pi`, os providers que têm o que materializar. O
`codex` descobre `.agents/skills` direto e carrega todas as skills canônicas: para ele
não há decisão por skill a declarar, e `pnpm skills enable|disable --provider codex`
é recusado — `pnpm skills context --provider codex` diz isso em vez de inventar um
conjunto filtrado.

O que materializa a declaração é `pnpm skills sync`, e só ele:

- `.claude/skills/<nome>` — links relativos para `.agents/skills/<nome>` e o
  manifesto `.claude/skills/.skills-sync.json`; o diretório é ignorado pelo Git e
  nunca versionado.
- `.pi/settings.json` — os padrões `!<nome>` das skills desligadas no Pi, mantendo
  o resto do arquivo (outras chaves e padrões escritos à mão) intacto. Também é
  artefato gerado e também nunca versionado: o que vale é a declaração versionada,
  e um settings por checkout não pode ser fonte de verdade para os outros.

Quem diagnostica é `pnpm skills doctor` (relatório, sem corrigir) e
`pnpm skills doctor --check` (sai `1` em qualquer achado, com a linha acionável). O gate do
pipeline roda `pnpm skills sync` antes do `doctor --check`; o `doctor` sozinho não repara drift.
O `sync` planeja Claude e Pi antes de escrever: um conflito em qualquer um não escreve nada.
`pnpm skills context --provider <provider>` mostra o conjunto efetivo e por que
cada skill oculta está oculta; `pnpm skills list` inventaria o diretório canônico.

## Limites

Não são unificados:

- tokens, cookies, perfis de navegador, sessões e histórico;
- chaves SSH, arquivos `.env*`, bases, volumes e caches;
- logs e artefatos de execução do Playwright;
- estado de worktrees e portas atribuídas dinamicamente;
- configurações privadas de Codex, Claude ou de outro agente sem formato
  público estável;
- serviços remotos, VPS e bootstrap de hosts.

Esses itens podem ter contrato de provisionamento ou exemplo sanitizado, mas
pertencem ao ambiente que executa a integração.

## Segurança e ciclo de vida

- O `.gitignore` e o `.dockerignore` cobrem estado, credenciais e artefatos.
- Exemplos usam placeholders; valores reais entram pelo ambiente no último
  momento.
- Hooks falham de modo não destrutivo quando o serviço de memória está
  indisponível.
- O runner Playwright cria contexto novo a cada execução e não mantém perfil.
- O ambiente local efêmero usa portas/volumes próprios e tem teardown explícito.
- Toda alteração da fonte canônica é validada por `.agents/scripts/validate.sh`
  (`pnpm agents:validate`): o script confere os arquivos e manifestos do contrato e
  delega ao motor (`packages/skills`, `pnpm skills doctor --check`) todas as regras
  de skill, a distribuição e os artefatos gerados. O mesmo modo roda no pipeline
  local, no grupo das verificações, então drift entre declaração e disco derruba o
  gate antes do build.

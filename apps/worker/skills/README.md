# Skills que vêm com o app

Uma pasta por skill, com um `SKILL.md`. Cada uma é um recurso do agente em `packages/contracts/src/agent-features.ts` (o nome e a
descrição do `SKILL.md`, e o nível de acesso) e entra nos papéis de `src/agents/general-agent/roles/catalog.ts` (ADR 0097). O worker as lê na partida.

| Skills | De onde vêm | Licença |
|---|---|---|
| `web-research` | deste repositório | — |
| `agent-desktop` | [vercel-labs/agent-desktop](https://github.com/vercel-labs/agent-desktop) em `433a9ca3624e44ebdd56827e9b5017fb19803a32`, **adaptada**: o que mudou está no começo do arquivo | Apache-2.0, `licenses/agent-desktop.txt` |
| as outras | [mattpocock/skills](https://github.com/mattpocock/skills) em `c00d7366b32ef2322bdf338c32962d7599c189d9`, sem mudança no texto (só ficou de fora `agents/openai.yaml`) | MIT, `licenses/mattpocock-skills.txt` |

Para atualizar as de fora, copie a pasta da versão nova por cima, troque o commit aqui e, se a descrição mudou, a cópia dela em
`agent-features.ts` e no Android (`AgentFeatures.kt`): um teste avisa. Não edite o texto delas: o que vale para todas
(como o nome de uma ferramenta que aqui é outro) está na instrução de `src/agents/general-agent/skills/capability.ts`.

Do repositório do Matt Pocock ficaram de fora `setup-matt-pocock-skills`, `ask-matt`, `grill-me` e `wait-what`, que preparam ou apelidam
as outras, e as pastas `in-progress` e `misc`. Quem quiser alguma a instala pela ficha do agente.

# Spec: Linha Pura na lista de tarefas

Status: esboço para revisão, nada implementado (2026-12-01).

Referência visual validada no protótipo interativo (`01 · Linha Pura` — tags e tipos humanos neutros, círculo mantido nas tarefas de agente, símbolo colorido reservado aos tipos de agente).

## 1. O que muda e por quê

Hoje o componente compartilhado `TaskRow` (`apps/web/src/components/tasks/task-row.tsx` e `apps/mobile/app/src/main/java/app/braid/mobile/ui/tasks/TaskRow.kt`) organiza cada tarefa em até três blocos verticais:

1. Título + status do agente por extenso (`"Concluído"`, `"Trabalhando"`) ou duração humana.
2. Ícone + código técnico do tipo em mono (`common`, `request`, `build_request`…) + quando + marcas (prioridade/provedor e projeto).
3. Linha das tags (`#tag`).
4. Abaixo, quando a tarefa tem subtarefas, `SubtaskDrawer` abre uma linha própria (`SubtaskToggle`, `40–44px`) com pizza, `"1 de 4 feitas"` e seta antes das subtarefas.

Essa estrutura deixa a lista visualmente densa ("busy"): o código do tipo em texto compete com o título e a data, o nome do status de agente duplica o que o ícone quadrado já comunica e tarefas simples ocupam 2–3 andares de altura.

Com a mudança (**Linha Pura**):
- Toda tarefa vai para **1 linha principal** (`min-height: 44px/dp`) com o **símbolo do tipo diretamente na frente do título** e **sem o nome/código do tipo**.
- **Subtarefas e tags** aparecem apenas quando existem, reunidas em uma **2ª linha silenciosa** alinhada ao título (`38px/dp`).
- Tarefas sem subtarefas nem tags ficam em **1 única linha pura**.

## 2. Especificação visual e comportamental (decisões fechadas)

### 2.1 Linha 1 (sempre 1 linha, `min-height: 44px/dp`)

Ordem da esquerda para a direita:

1. **Controle esquerdo (`24–28px` visual, área de toque `44×44` sem empurrar a grade)**:
   - **Tarefa humana**: `TaskStatusGlyph` (círculo de status clicável, ou ponto azul na tarefa de referência).
   - **Tarefa de agente**: **mantém o mesmo círculo** (`TaskSituationGlyph` para pedidos terminados com situação — círculo vazio, círculo com dois vistos ou marcador) ou o ponto circular inerte quando em andamento/sem situação (`AgentLead`). Não usa contorno quadrado na esquerda.
2. **Símbolo do tipo de tarefa diretamente à frente do título (`TaskKindMark`)**:
   - Renderiza apenas o glifo SVG (`14px/dp` no web/Android); **o texto do tipo (`common`, `request`, etc.) é removido da linha**.
   - O nome legível do tipo continua acessível para leitores de tela (`aria-label` / `contentDescription`, ou incorporado na descrição da linha) e permanece visível na tela de detalhe da tarefa.
3. **Título**:
   - Uma única linha truncada com reticências (`white-space: nowrap; overflow: hidden; text-overflow: ellipsis` / `maxLines = 1, TextOverflow.Ellipsis`).
4. **Ponta direita (`aside-cluster`, fonte mono com `tabular-nums`)**:
   - **Tempo**: `quando` (`Hoje, 08:00`, `Era ontem`, `há 3 dias`, `28 nov, 18:00` ou regra da série; versão curta em telas estreitas `≤ 420px`, ex.: `Ontem`, `08:00`, `há 3d`). Quando houver duração planejada (humana) ou duração de execução (agente), exibe `· <duração>` ao lado (`Hoje, 08:00 · 30 min`, `há 3 dias · 1m 40s`).
   - **Status do agente**: somente o ícone quadrado `AgentStatusIcon` em **`16×16 px/dp`** (`rx=4.6` / canto equivalente), **sem o rótulo por extenso** (`"Concluído"`, `"Trabalhando"`) na linha. O texto completo segue no `aria-label` do ícone.
   - **Projeto (`ProjectMark`)**: quadrado com as iniciais em **`16×16 px/dp` e raio `4.6px/dp`**, exatamente do mesmo tamanho e geometria externa do `AgentStatusIcon`, formando uma coluna direita uniforme. (No projeto padrão `diario`, fundo neutro `--muted-foreground`; nos demais, cor derivada de `projectHue`).

### 2.2 Divisória entre itens

- A linha separadora horizontal (`1px`, `--hairline`) **inicia após o botão de status/situação esquerdo** (`left: 38px/dp` — alinhada ao início do símbolo do tipo e do título), não cruzando a coluna do círculo esquerdo.
- Quando a tarefa possui subtarefas abertas, a divisória fica **abaixo de toda a árvore de subtarefas** (ou seja, entre um item-pai completo e o próximo item da lista).

### 2.3 Linha 2 unificada (condicional — subtarefas e tags)

- **Quando não há subtarefas nem tags**: a Linha 2 não é renderizada (o item fica em 1 linha pura).
- **Alinhamento**: `margin-left: 38px/dp` (mesma borda esquerda do símbolo do tipo, do título e da divisória recuada).
- **Ordem interna**:
  1. **Subtarefas primeiro** (quando `subtasks.length > 0`): botão compacto inline com mini-pizza (`12px`), contagem (`N/M subtarefas` ou `N/M` em telas estreitas `≤ 420px`) e seta `▾`. Substitui a linha separada `SubtaskToggle` de `40–44px` dentro do `SubtaskDrawer`. Tocar nesse controle alterna a abertura da árvore de subtarefas sem abrir o detalhe da tarefa.
  2. **Separador** `·` em tom apagado quando há subtarefas **e** tags.
  3. **Tags em seguida**:
     - **Sem cor e sem fundo colorido**: exibidas em texto neutro apagado (`--faint` / `--muted-foreground` no web e `onSurfaceVariant` no Android), no formato `#tag`. (Cores de tag por `hueForTag` continuam exclusivas de filtros/edição, como já documentado em `TaskRow.kt`.)
     - **Muitas tags**: limitadas a **1 única fileira** na 2ª linha, exibindo as primeiras tags que cabem e fechando o restante com um marcador neutro `+N` (ex.: `#leitura #whatsapp +4`).

### 2.4 Árvore de subtarefas aberta (`SubtaskDrawer`)

- O fio vertical de `1px` (`--border` / `outline`) desce continuamente do centro do botão de status da tarefa-pai (`left: 12–14px/dp`) sem interrupção através da Linha 2 até os cotovelos (`border-bottom-left-radius: 8–9px`) das subtarefas.
- Cada linha de subtarefa segue a mesma anatomia compacta (`min-height: 36px/dp`):
  - Glifo de status humano (`16–18px`) ou ponto inerte à esquerda (para subtarefa de agente).
  - Símbolo do tipo (`12px`) diretamente à frente do título (`13.5–14px/dp`), seguindo a mesma regra de cor (neutro se humana; colorido + cápsula se agente).
  - À direita: quando (oculto se `"Sem data"`), duração se houver e `AgentStatusIcon` (`16×16`) na subtarefa de agente.

### 2.5 Distinção entre tarefa de Agente de IA e tarefa Humana (regra de cores)

| Elemento | Tarefa Humana | Tarefa de Agente de IA |
|---|---|---|
| Controle esquerdo | Círculo de status (`TaskStatusGlyph`) | **Mesmo círculo** (`TaskSituationGlyph`) ou ponto circular inerte |
| Símbolo do tipo | **Neutro** (`--muted-foreground`, sem cor, sem cápsula) | **Colorido em OKLCH** dentro de cápsula suave `20×20` (`14%` fundo, `24%` borda, raio `5px`) |
| Tags | **Neutras** (texto em `--faint`, sem cor/fundo) | **Neutras** (texto em `--faint`, sem cor/fundo) |
| Ponta direita | Tempo + duração + `ProjectMark` (`16×16`) | Tempo + duração de execução + `AgentStatusIcon` (`16×16`) + `ProjectMark` (`16×16`) |

#### Matizes OKLCH para tipos de agente (a definir como tokens em `packages/theme` e `globals.css`)

Os tipos de agente usam a mesma escala de luminosidade e croma dos tokens de domínio existentes (`--kind-lightness` / `--kind-chroma`: claro `L=0.53, C=0.10`; escuro `L=0.80, C=0.095`), respeitando a regra de `css-module-colors.test.ts` (zero hex/rgb hardcoded em CSS modules) e `theme-tokens.test.ts`:

- `request`: `187.8` (teal da marca)
- `chat`: `342` (rosa suave)
- `build_request`: `212` (cobalto)
- `review_request`: `38` (cobre/âmbar)
- `search_request`: `252` (azul-índigo)
- `inquiry_request`: `152` (verde-sálvia)
- `save_content`: `288` (lavanda fria, alinhada a `--sleep`)
- `save_content_with_transcription`: `14` (coral suave)
- `cron`: `232.5` (azul rotina)
- `step`: `220` (ardósia neutra)

## 3. Contrato e dados (sem mudança de API)

`TaskCardDto` (`packages/contracts/src/tasks/task.dto.ts`) já entrega todos os campos necessários para a renderização sem alterar endpoints nem DTOs:
- `actor`, `kind`, `status`, `situation`, `name`, `project`, `tags`, `parentTaskId`, `recurrence`, `startedAt`, `estimatedFinishAt`, `finishedAt`, `longRunning`, `priority`, `model`, `hermes`.

Novas funções puras recomendadas (com geração de fixtures para paridade TS ↔ Kotlin):
- `cardRunDurationLabel(card, now)`: calcula a duração de execução da tarefa de agente (`finishedAt - startedAt` quando finalizada; `now - startedAt` quando em execução `starting`/`running`) no formato compacto (`1m 40s`, `18m`, `1h05`), ou `null` se não aplicável.
- `cardWhenCompactLabel(card, now, options)`: versão abreviada para telas estreitas (`Ontem`, `08:00`, `há 3d`, `28 nov`), mantendo `cardWhenLabel` completo para larguras padrão.
- `visibleRowTags(tags, limit)`: particiona as tags visíveis da 2ª linha e a contagem `+N` restante.
- `agentKindHue(kind)` em `packages/theme`: fonte única de verdade dos matizes dos tipos de agente para web e Android.

## 4. Arquivos impactados

- **Tema compartilhado (`packages/theme`)**:
  - `packages/theme/src/tokens.ts` e `packages/theme/src/theme.ts`: tokens de luminosidade/croma para os símbolos de agente e `agentKindHue(kind)`.
  - `packages/theme/src/theme.test.ts`: cobertura dos novos tokens/função.
- **Web (`apps/web`)**:
  - `apps/web/src/styles/globals.css`: custom properties `--kind-lightness` e `--kind-chroma` nos blocos `:root` e `.dark` (em sincronia com `theme-tokens.test.ts`).
  - `apps/web/src/lib/tasks/card-text.ts` (+ `card-text.test.ts`): `cardRunDurationLabel` e formato compacto.
  - `apps/web/src/components/tasks/task-kind-mark.tsx` e `apps/web/src/components/tasks/task-glyphs.module.css`: remover o texto `kind` da linha (ou torná-lo `sr-only` / opcional `showCode` para o detalhe), adicionar suporte à cápsula colorida quando `actor === "agent"` e neutro quando `actor === "human"`.
  - `apps/web/src/components/tasks/task-row.tsx` e `apps/web/src/components/tasks/task-row.module.css`: nova Linha 1 + Linha 2 unificada (subtarefas + tags neutras + `+N`), divisória recuada em `38px`, paridade `16×16` já usada no `ProjectMark` com `AgentStatusIcon`.
  - `apps/web/src/components/task-list/subtask-drawer.tsx`, `apps/web/src/components/task-list/subtasks.module.css`, `apps/web/src/components/task-list/TaskListScreen.tsx`, `apps/web/src/components/task-list/tasks.module.css`: integrar o controle `N/M subtarefas ▾` na Linha 2 da tarefa-pai, manter fio contínuo sem quebra e ajustar divisória para `38px` abaixo da árvore aberta.
  - `apps/web/src/components/agenda/agenda-day.tsx` e `apps/web/src/components/agenda/agenda.module.css`: alinhar o espaçamento e divisória da `TaskRow` na Agenda.
- **Fixtures e Mobile (`scripts/mobile` e `apps/mobile`)**:
  - `scripts/mobile/generate-fixtures.ts` e `.github/workflows/ci.yml` (caso o gerador passe a importar novos módulos do web).
  - `apps/mobile/app/src/main/java/app/braid/mobile/core/designsystem/Color.kt` e `Theme.kt`: cores de tipo de agente espelhadas de `packages/theme`.
  - `apps/mobile/app/src/main/java/app/braid/mobile/ui/tasks/TaskGlyphs.kt`, `TaskRowLayout.kt`, `TaskRow.kt`, `SubtaskDrawer.kt`, `TasksScreen.kt`.
  - `docs/mobile-parity.md`: atualizar as linhas de `Agenda` e `Tarefas` (incluindo `Gaveta de subtarefas`) para refletir o novo desenho.

## 5. Pontos em aberto para confirmar antes da implementação

1. **Tipografia (`Adwaita Sans` + `Adwaita Mono` vs `Figtree` + `JetBrains Mono`)**:
   - O protótipo usou `Adwaita Sans` + `Adwaita Mono`. Devemos trocar a família tipográfica do app inteiro (`apps/web/src/app/layout.tsx`, `globals.css` e `apps/mobile/.../Type.kt` + arquivos `.ttf` em `res/font` e `apps/web/src/fonts/`) para `Adwaita Sans` / `Adwaita Mono` (verificando licença), usar apenas na lista de tarefas, ou manter `Figtree` + `JetBrains Mono` atuais?
2. **Prioridade humana e marca de provedor/Hermes**:
   - Para manter a Linha 1 limpa, propomos: (a) omitir prioridade `low` e `medium` na linha (mostrar `TaskPriorityMark` apenas em `high` e `urgent`, ou deixar só nos filtros/detalhe); (b) ocultar `ProviderMark` / `HermesChatMarks` na Linha 1 (ou movê-los para a ponta direita da Linha 2 quando houver). Confirmar preferência.
3. **Ação ao tocar em `+N` nas tags**:
   - Expandir as tags restantes inline na própria lista (`stopPropagation` sem navegar) ou manter o toque na linha inteira abrindo o detalhe da tarefa (com `+N` apenas informativo)?
4. **Aplicação na Agenda (`AgendaDay`)**:
   - Como `AgendaDay` já usa `TaskRow` para tarefas vindas da API (`apps/web/src/components/agenda/agenda-day.tsx`), confirmar se a Linha Pura vale integralmente para **Tarefas e Agenda** (recomendado para manter unidade do app).

## 6. Plano de execução e critérios de aceitação

### Fases
1. **Fase 1 — Contratos visuais e helpers puros**: adicionar `agentKindHue` e tokens em `packages/theme`, `cardRunDurationLabel` / `cardWhenCompactLabel` / `visibleRowTags` em `apps/web/src/lib/tasks/`, e gerar fixtures compartilhadas.
2. **Fase 2 — Web (`apps/web`)**: refatorar `TaskKindMark`, `TaskRow`, `SubtaskDrawer`, `TaskListScreen` e `AgendaDay`, preservando `data-*` attributes ou atualizando testes afetados (`task-row.test.tsx`, `task-glyphs.test.tsx`, `TaskListScreen.test.tsx`, `theme-tokens.test.ts`, `css-module-colors.test.ts`).
3. **Fase 3 — Android (`apps/mobile`) e paridade**: portar o layout e as cores de tipo de agente no Compose (`TaskRowLayout.kt`, `TaskRow.kt`, `SubtaskDrawer.kt`, `TaskGlyphs.kt`), rodar `pnpm --filter @repo/mobile run test` e atualizar `docs/mobile-parity.md`.
4. **Fase 4 — Validação visual em worktree isolada**: validar em `560px` (web) e `390px` (celular) nos temas Névoa e Hermes, garantindo ausência de regressão de toque (`44×44`) e leitura acessível.

### Critérios de aceitação
- Nenhuma tarefa exibe o nome/código do tipo (`common`, `request`…) visível na lista; o símbolo do tipo aparece sempre imediatamente antes do título.
- Tarefas de agente mantêm o círculo à esquerda igual às tarefas humanas; apenas símbolos de tipo de agente recebem cor (+ cápsula suave).
- Tags são sempre neutras, sem cor nem fundo colorido, na 2ª linha com overflow `+N`.
- `ProjectMark` e `AgentStatusIcon` medem exatamente `16×16 px/dp` com raio `4.6`.
- A divisória entre itens começa após a coluna do botão de status (`38px/dp`) e respeita a árvore de subtarefas aberta com fio contínuo.
- Todos os testes do monorepo (`pnpm test`, `css-module-colors.test.ts`, `theme-tokens.test.ts`, `pnpm --filter @repo/mobile run test`) passam sem regressões.

---
status: accepted
date: 2026-12-07
---

# O treino do relógio é um artefato por sessão, com um tipo por modalidade

## Contexto

O Hermes lê os arquivos `.fit` do relógio, mas o Braid só tinha o `training` (exercícios do catálogo, sem frequência
cardíaca, zonas, parciais ou GPS) e artefatos de texto. O dono pediu um desenho próprio para caminhada ou corrida,
esteira e treino livre, no projeto Saúde, e que o Hermes sempre registre assim um treino dele.

## Decisão

1. **Três tipos de artefato**: `walking_running`, `treadmill` e `free_training`. São o registro do que aconteceu; o
   `training` continua sendo o treino montado na tarefa.
2. **Uma ferramenta, `save_workout`**, com `type`, sobre `POST /api/tasks/workout`. A sessão é identificada por dono e
   início; regravar atualiza, também para corrigir o tipo (o nome automático acompanha; o que a pessoa deu fica). A API cria a tarefa de treino de referência e acha ou cria o projeto Saúde.
   Só essa gravação liga uma tarefa como criadora da sessão: outra pode usá-la, e a API recusa que a tome para si. Fora do `save_workout`, o artefato não deixa os três tipos de sessão.
3. **Só leitura no app.** Corrigir é o Hermes gravar a mesma sessão de novo.
4. **A regra "sempre assim" mora na descrição das ferramentas** (que acompanha o deploy do MCP) e nas skills
   `wearable-workout-data` e `personal-tasks-and-timeline`. A conversão de unidades é do `fit_to_braid.py`, não do
   modelo.
5. **O Hermes chama a ferramenta ele mesmo**, sem delegar ao perfil `braid_bot`.

> Nota ([ADR 0044](./0044-o-hermes-sai-do-repositorio.md)): os itens 3 a 5 falam do Hermes e das skills dele (`wearable-workout-data`,
> `personal-tasks-and-timeline`), que saíram do repositório. A ferramenta `save_workout` e os três tipos de artefato seguem; quem
> lê o `.fit` e a regra "sempre assim" ficaram sem dono, e a retomada está na issue
> [#359](https://github.com/devamaral2/timeline_project/issues/359).

6. **O trajeto não sai pelo link da agenda** ([ADR 0027](./0027-link-da-agenda-somente-leitura.md)): o visitante vê o
   treino sem o GPS, que costuma apontar a casa do dono.

## Alternativas rejeitadas

- **Estender o `training`**: o dado dele é uma lista de exercícios do catálogo; a tela de uma sessão do relógio é outra.
- **Delegar ao `braid_bot`**: o perfil tem as mesmas ferramentas e skills; a delegação só acrescenta um passo onde o
  pedido pode se perder.

## Consequências

- `save_workout` só chega ao Hermes depois do deploy do MCP **e** de entrar no `include` do `config.yaml` do volume.
- O trajeto guardado são até 200 pontos de GPS, que ficam no banco do Braid.
- A criação por IA dentro do app (sem o Hermes) segue criando o `training`.

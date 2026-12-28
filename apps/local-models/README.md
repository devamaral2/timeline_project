# Candeia Modelos

O programa que o web instala no computador da pessoa para rodar modelos de IA nele, sem o app de desktop
([ADR 0100](../../docs/adr/0100-modelos-locais-pelo-web-com-programa-proprio-e-busca-no-ollama.md)). Linux x86_64, sem tela, sem sudo.

O navegador não roda nem alcança nada no computador: ele fala com o servidor. O programa relata o computador, lê os pedidos (baixar,
parar, excluir) na resposta, espera as ordens de conversa e responde com o `llama-server`. É o mesmo contrato do app Candeia
(`packages/contracts/src/machines.ts`).

## Instalar, atualizar e remover

Em Provedores > Modelos no computador, "Instalar neste computador" mostra o comando, com um código que serve uma vez por 15 minutos.
Rodar um comando novo no mesmo computador atualiza o programa e mantém os modelos, as conversas e o lugar dele na lista.

```bash
systemctl --user status candeia-modelos          # está ligado?
journalctl --user -u candeia-modelos -n 50       # o que ele disse
curl -fsSL <web>/local-models/install.sh | sh -s -- --remove   # tira tudo, inclusive modelos e conversas
```

Tudo mora em `~/.local/share/candeia-modelos`: `config.json` (o servidor e a chave, 0600), `models/`, `engine/` (o `llama-server`),
`chats/` (o histórico, que o servidor não tem) e o Node do programa. O serviço é `~/.config/systemd/user/candeia-modelos.service`.

Remover o computador no web revoga a chave dele: depois de 5 minutos recusado, o programa sai com o código 77 e o systemd não o religa.
Os arquivos ficam até o `--remove`.

## Desenvolver

| Arquivo | O que faz |
| --- | --- |
| `service.ts` | o programa ligado: o relato, os pedidos e as ordens |
| `library.ts`, `download.ts` | os modelos no disco: baixar com retomada, conferir o sha256, excluir |
| `engine.ts`, `llama-server.ts` | instalar o `llama-server` fixado e mantê-lo aberto com um modelo por vez |
| `turns.ts`, `chat.ts`, `chat-store.ts` | uma resposta por conversa, o que cabe no contexto e o histórico |
| `memory.ts` | se o modelo cabe, pela memória livre (a mesma conta do `modelfit.cpp` do desktop) |

```bash
pnpm test:related apps/local-models/src/service.ts
pnpm --filter @repo/local-models build   # dist/candeia-modelos.cjs e dist/install.sh, com o sha256 escrito
```

`pnpm dev` e o build do web copiam os dois para `apps/web/public/local-models` (`apps/web/scripts/copy-local-models.mjs`). Para testar
o instalador sem mexer no seu computador, aponte `XDG_DATA_HOME` e `XDG_CONFIG_HOME` para uma pasta vazia.

A versão do `llama-server` e os sha256 dela são os mesmos de `apps/desktop/src/llamainstall.cpp`: troque nos dois.

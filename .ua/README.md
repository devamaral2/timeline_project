# Knowledge graph do Braid

Gerado com o pipeline do [Understand-Anything](https://github.com/Egonex-AI/Understand-Anything) (plugin v2.9.8) em 29/11/2026, commit `6472fb66e`.

## O que tem aqui

- `knowledge-graph.json` — grafo completo (nós, arestas, camadas e tour guiado).
- `fingerprints.json` — baseline para atualizações incrementais.
- `meta.json` — commit analisado e contagem de arquivos.
- `intermediate/scan-result.json` — inventário determinístico mantido para o modo incremental.

## Números da análise

- 2.455 arquivos escaneados (1.698 de código), 1.228 com imports internos resolvidos.
- 4.518 nós: 1.825 arquivos, 1.485 funções, 523 classes, 363 configs, 249 documentos, 45 tabelas, 26 serviços.
- 9.595 arestas: 4.768 imports, 1.913 contains, 1.551 exports, 617 tested_by, 250 calls.
- 10 camadas e tour guiado de 12 passos.

## Como foi gerado

1. `scan-project.mjs` + `extract-import-map.mjs` + `compute-batches.mjs` (determinístico).
2. `extract-structure.mjs` para os 136 batches (tree-sitter, incluindo Kotlin).
3. 136 subagentes `opencode-go/deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1017) analisando cada batch em paralelo, 5 por vez.
4. `merge-batch-graphs.py`, camadas determinísticas por app/pacote, tour gerado por subagente e `normalize-tour.mjs`.
5. Validação inline do schema, `build-fingerprints.mjs` e `meta.json`.

## Abrir o dashboard

```bash
node /tmp/opencode/ua/understand-anything-plugin/packages/viewer/bin/viewer.mjs "$PWD" --port 5199
```

O terminal imprime a URL com token. Para atualizar depois de novos commits, rode o skill `/understand` do plugin de dentro do repositório (modo incremental).

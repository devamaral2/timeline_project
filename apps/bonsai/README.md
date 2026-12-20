# apps/bonsai

O servidor local do Bonsai 2 Ternary 9B, a roteadora do chat e o caminho rápido do banco (ADR 0056). Não é um pacote pnpm e
não sobe com `pnpm dev`.

## Rodar

```sh
python3 -m venv .venv && .venv/bin/pip install -r apps/bonsai/requirements.txt
# O modelo: prism-ml/Ternary-Bonsai-2-9B-gguf, arquivo Ternary-Bonsai-2-9B-Q2_0.gguf (2,5 GB; confira o SHA256SUMS do repositório).
BONSAI_MODEL_PATH=/caminho/Ternary-Bonsai-2-9B-Q2_0.gguf .venv/bin/python -I apps/bonsai/server.py
```

No `.env.local` do worker: `BONSAI_URL=http://127.0.0.1:8089` (e `BONSAI_TOKEN`, se o servidor tiver um).

Variáveis: `BONSAI_MODEL_PATH` (obrigatória), `BONSAI_HOST` (127.0.0.1), `BONSAI_PORT` (8089), `BONSAI_THREADS` (os núcleos),
`BONSAI_CTX` (8192), `BONSAI_TOKEN`, `BONSAI_PREFIX_CACHE` (8 estados guardados).

## A rota

`POST /v1/complete` com `{ system, user, choices? | grammar?, max_tokens? }` devolve `{ text, model, ms, first_token_ms,
prompt_tokens, completion_tokens, prefix_cached }`. Sem pensar, temperatura 0. O estado depois do texto de sistema fica
guardado: o primeiro pedido de cada texto de sistema é lento (o do caminho rápido da consulta, ~2,5 mil tokens, leva uns
2 min numa CPU de 4 núcleos); os seguintes só leem o texto do usuário. Uma inferência por vez.

## Avaliação

`apps/bonsai/eval/` tem os casos sintéticos em português e o script que mede acerto e tempo contra um servidor no ar
(`node --import tsx apps/bonsai/eval/eval.ts`, com `BONSAI_URL`).

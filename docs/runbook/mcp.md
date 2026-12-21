# Ligar o seu agente ao app pelo MCP

O MCP do app deixa o seu agente (Claude Code, Codex ou outro) ler e escrever as suas tarefas, artefatos, projetos,
rotinas e tarefas agendadas. Ele age como você, com o seu papel, e só alcança o que é seu (ADR 0060).

| O quê | Valor |
| --- | --- |
| Endereço | `https://api.braidapp.site/mcp` |
| Transporte | Streamable HTTP (não é SSE nem stdio) |
| Autenticação | cabeçalho `Authorization: Bearer <chave de acesso>`, sem OAuth |

A **chave de acesso** começa com `bak_`. Ela não apaga nada e não cria conversa nem execução, e não entra na conta, no
Vault, nas conexões nem na administração. Trate como senha: uma chave por agente e por máquina, com validade, e revogue a
que vazar.

## 1. Criar a chave

Criar, listar e revogar pedem uma sessão. Enquanto não há tela para isso, é pelo terminal (precisa de `curl` e `jq`):

```bash
API=https://api.braidapp.site
printf 'Email: '; read -r EMAIL
printf 'Senha: '; read -rs SENHA; echo

SESSAO=$(EMAIL="$EMAIL" SENHA="$SENHA" jq -n '{email: env.EMAIL, password: env.SENHA}' \
  | curl -sS -H 'content-type: application/json' --data-binary @- "$API/auth/login" | jq -r .accessToken)
unset SENHA

# Cria. A chave inteira (campo "key") só aparece nesta resposta: guarde-a agora.
# "expiresAt" é opcional; sem ele a chave não vence.
curl -sS -X POST "$API/auth/access-keys" -H "authorization: Bearer $SESSAO" -H 'content-type: application/json' \
  -d '{"name":"notebook","expiresAt":"2027-12-31T23:59:59Z"}' | jq

# Lista (nome, final da chave, validade e último uso) e revoga.
curl -sS "$API/auth/access-keys" -H "authorization: Bearer $SESSAO" | jq
curl -sS -X DELETE "$API/auth/access-keys/<id>" -H "authorization: Bearer $SESSAO" -w '%{http_code}\n'   # 204
```

Os exemplos abaixo leem a chave da variável `BRAID_ACCESS_KEY`, para ela não ficar escrita na configuração do agente.
Exporte-a no ambiente de onde o agente é aberto (o perfil do shell, por exemplo):

```bash
export BRAID_ACCESS_KEY='bak_…'
```

## 2. Claude Code

[Documentação](https://code.claude.com/docs/en/mcp).

```bash
claude mcp add --transport http --scope user braid https://api.braidapp.site/mcp \
  --header 'Authorization: Bearer ${BRAID_ACCESS_KEY}'
claude mcp get braid
```

As aspas simples são de propósito: o que fica gravado é `${BRAID_ACCESS_KEY}`, e o Claude Code troca pelo valor a cada
vez que abre. O `claude mcp get` deve mostrar a conexão feita; numa sessão, `/mcp` lista as ferramentas. `--header` vem
por último.

Para deixar no `.mcp.json` de um projeto (pode ir para o Git, porque a chave não está nele):

```json
{
  "mcpServers": {
    "braid": {
      "type": "http",
      "url": "https://api.braidapp.site/mcp",
      "headers": { "Authorization": "Bearer ${BRAID_ACCESS_KEY}" }
    }
  }
}
```

## 3. Codex

[Documentação](https://developers.openai.com/codex/mcp).

```bash
codex mcp add braid --url https://api.braidapp.site/mcp --bearer-token-env-var BRAID_ACCESS_KEY
codex mcp list
```

É o mesmo que escrever em `~/.codex/config.toml`, que a CLI, a extensão do editor e o app de desktop leem:

```toml
[mcp_servers.braid]
url = "https://api.braidapp.site/mcp"
bearer_token_env_var = "BRAID_ACCESS_KEY"
```

Em `bearer_token_env_var` vai o **nome** da variável, não a chave. Na TUI, `/mcp` mostra o servidor.

## 4. Outro cliente

Qualquer cliente que fale [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
e deixe definir um cabeçalho serve. Informe o endereço, escolha o transporte HTTP (alguns chamam de `streamable-http`) e
ponha o cabeçalho `Authorization: Bearer <chave>`. O nome dos campos muda de cliente para cliente: confira na
documentação dele.

O servidor não guarda sessão (não há `Mcp-Session-Id`) e só atende `POST`; um `GET` recebe `405`, que a especificação
permite. Um cliente que só fale stdio ou exija OAuth não liga direto.

Para conferir a chave sem cliente nenhum:

```bash
curl -sS https://api.braidapp.site/mcp \
  -H "authorization: Bearer $BRAID_ACCESS_KEY" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq -r '.result.tools[].name'
```

## Quando não funciona

| O que aparece | O que é |
| --- | --- |
| `401` | falta o cabeçalho, ou a chave está errada, revogada ou vencida, ou a pessoa dona dela está suspensa |
| `429` com `Retry-After` | muitas tentativas com chave errada; espere o tempo indicado |
| `413` | o pedido passou de 256 KB; divida o texto |
| erro dentro da resposta de uma ferramenta | o papel da pessoa não permite, o item não existe (ou é de outra pessoa), ou a `revision` mudou desde a leitura |

## Para quem opera

O caminho é `agente → auth → MCP → auth → API`. O auth confere a chave na entrada, repassa ao MCP só o necessário, e o
MCP chama a API de volta pelo auth com a mesma chave, que confere de novo e põe a identidade. Nada que o cliente diga sobre
quem é ou de qual execução vem é lido.

| Variável | Onde | Valor |
| --- | --- | --- |
| `MCP_SERVICE_URL` | auth | endereço interno do MCP |
| `AUTH_SERVICE_URL` | MCP | endereço interno do auth |

O MCP não tem Ingress: a NetworkPolicy `mcp-from-api-and-auth-only` só deixa entrar o pod da API (o agente do app, que
ainda usa o caminho antigo) e o do auth. A verificação do release confere que `api.<domínio>/mcp` sem credencial responde
`401`.

O agente do app usa o mesmo caminho quando há o emissor do token por execução (`AUTH_INTERNAL_URL` no worker; em produção pelo
Service interno do auth, [ADR 0061](../adr/0061-token-por-execucao-assinado-pelo-auth.md) e [ADR 0069](../adr/0069-identidade-do-worker-em-producao.md)): no lugar da chave vai o token da execução,
de destino `app-mcp`, que o auth confere a cada pedido com a situação da pessoa. O MCP precisa alcançar o
`AUTH_SERVICE_URL` para buscar o JWKS e repassar as chamadas.

Em desenvolvimento, `pnpm dev` sobe o MCP junto, e o endereço é o do auth local: `http://localhost:<AUTH_PORT>/mcp`.

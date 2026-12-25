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

Não há tela para isso ([ADR 0094](../adr/0094-provedores-e-o-unico-lugar-das-chaves.md)): a chave se cria pela API, com a sua sessão.
As chaves criadas antes continuam valendo. Dê um nome à chave (uma por agente e por máquina) e, se quiser, a validade
(`"expiresAt": "2027-03-01T00:00:00.000Z"`). A chave inteira aparece só nessa resposta, no campo `key`.

```bash
API=https://api.braidapp.site
read -r 'EMAIL?E-mail: ' && read -rs 'SENHA?Senha: '   # no bash: read -rp 'E-mail: ' EMAIL; read -rsp 'Senha: ' SENHA
TOKEN=$(jq -n --arg email "$EMAIL" --arg password "$SENHA" '{$email, $password}' \
  | curl -sS "$API/auth/login" -H 'content-type: application/json' -d @- | jq -r .accessToken)

# criar
curl -sS "$API/auth/access-keys" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"name":"meu notebook"}'
# ver as que existem, com o id e o último uso
curl -sS "$API/auth/access-keys" -H "authorization: Bearer $TOKEN" | jq
# revogar (vale na hora)
curl -sS -X DELETE "$API/auth/access-keys/ID_DA_CHAVE" -H "authorization: Bearer $TOKEN"
```

Nas configurações abaixo, ponha a chave no lugar de `COLE_SUA_CHAVE_AQUI`. Elas gravam a chave na
configuração do agente. Para a chave não ficar escrita lá, use a variável `BRAID_ACCESS_KEY` (formas indicadas em cada
seção), exportada no ambiente de onde o agente é aberto (o perfil do shell, por exemplo):

```bash
export BRAID_ACCESS_KEY='bak_…'
```

## 2. Claude Code

[Documentação](https://code.claude.com/docs/en/mcp).

```bash
claude mcp add --transport http --scope user braid https://api.braidapp.site/mcp --header 'Authorization: Bearer COLE_SUA_CHAVE_AQUI'
```

Se já existir um `braid`, apague antes com `claude mcp remove --scope user braid`. Depois, `claude mcp get braid` deve
mostrar a conexão feita; numa sessão, `/mcp` lista as ferramentas.

Com a variável, as aspas simples são de propósito: o que fica gravado é `${BRAID_ACCESS_KEY}`, e o Claude Code troca pelo
valor a cada vez que abre. `--header` vem por último.

```bash
claude mcp add --transport http --scope user braid https://api.braidapp.site/mcp \
  --header 'Authorization: Bearer ${BRAID_ACCESS_KEY}'
```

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

Cole no fim de `~/.codex/config.toml`, que a CLI, a extensão do editor e o app de desktop leem, e abra o Codex de novo:

```toml
[mcp_servers.braid]
url = "https://api.braidapp.site/mcp"
http_headers = { Authorization = "Bearer COLE_SUA_CHAVE_AQUI" }
```

Se já existir `[mcp_servers.braid]`, troque o bloco antigo por este. Na TUI, `/mcp` mostra o servidor.

Com a variável, no lugar de `http_headers` vai o **nome** dela, não a chave:

```bash
codex mcp add braid --url https://api.braidapp.site/mcp --bearer-token-env-var BRAID_ACCESS_KEY
codex mcp list
```

```toml
[mcp_servers.braid]
url = "https://api.braidapp.site/mcp"
bearer_token_env_var = "BRAID_ACCESS_KEY"
```

## 4. Outro cliente

Qualquer cliente que fale [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
e deixe definir um cabeçalho serve:

```text
Endereço: https://api.braidapp.site/mcp
Transporte: Streamable HTTP
Cabeçalho: Authorization: Bearer COLE_SUA_CHAVE_AQUI
```

Alguns clientes chamam o transporte de `streamable-http`, e o nome dos campos muda de um para outro: confira na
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
MCP chama a API de volta pelo auth com a mesma chave, que confere de novo e assina o crachá da chamada. Em cada salto o auth
assina um crachá curto (`x-auth-badge`, 30 s, [ADR 0070](../adr/0070-saem-os-segredos-combinados.md)) para aquele método e caminho:
o MCP só atende `POST /mcp` com o crachá de audiência `mcp` que combine com a chave ou o token (o `/health` fica aberto), e a API
tira a identidade só do crachá. Nada que o cliente diga sobre quem é ou de qual execução vem é lido.

| Variável | Onde | Valor |
| --- | --- | --- |
| `MCP_SERVICE_URL` | auth | endereço interno do MCP |
| `AUTH_SERVICE_URL` | MCP | endereço interno do auth |
| `MCP_PUBLIC_URL` | web | endereço público do MCP, que `GET /api/session/access-keys` devolve (`https://api.<domínio>/mcp`) |

O MCP não tem Ingress: a NetworkPolicy `rede-mcp` só deixa entrar o pod do auth ([mapa da rede](../rede-do-cluster.md)). A verificação do release confere
que `api.<domínio>/mcp` sem credencial responde `401`.

O agente do app usa o mesmo caminho quando há o emissor do token por execução (`AUTH_INTERNAL_URL` no worker; em produção pelo
Service interno do auth, [ADR 0061](../adr/0061-token-por-execucao-assinado-pelo-auth.md) e [ADR 0069](../adr/0069-identidade-do-worker-em-producao.md)): no lugar da chave vai o token da execução,
de destino `app-mcp`, que o auth confere a cada pedido com a situação da pessoa. O MCP precisa alcançar o
`AUTH_SERVICE_URL` para buscar o JWKS e repassar as chamadas.

Em desenvolvimento, `pnpm dev` sobe o MCP junto, e o endereço é o do auth local: `http://localhost:<AUTH_PORT>/mcp` (o
web usa esse quando `MCP_PUBLIC_URL` não está definida).

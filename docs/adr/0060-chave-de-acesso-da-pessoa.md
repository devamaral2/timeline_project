---
status: proposed
date: 2026-12-21
---

# Chave de acesso da pessoa: a chave de dispositivo com outro prefixo e uma lista fechada de rotas

## Contexto

A pessoa quer ligar o próprio agente (Claude Code, Codex ou outro) ao app e que ele aja como ela (spec #431). Até aqui só
havia a sessão, que dura pouco e pede senha, e a **Chave de dispositivo**, emitida por comando para os serviços do computador
de casa. O MCP do app aceita um segredo único da instalação, preso a uma pessoa na configuração.

Uma credencial de vida longa que fica no arquivo de configuração de um agente vaza mais fácil que uma sessão. O que ela abre
precisa ser pouco, decidido no servidor e fechado por padrão.

## Decisão

1. **A mesma tabela e o mesmo cuidado da chave de dispositivo.** `device_keys` ganha `kind` (`device` ou `access`), o final
   da chave e a validade. O prefixo é `bak_`. O banco guarda o hash SHA-256 (a chave tem 256 bits), os 4 últimos caracteres,
   o nome, a criação, a validade, o último uso e a revogação. A chave inteira só existe na resposta da criação.
2. **Gestão só com sessão.** `GET`, `POST /auth/access-keys` e `DELETE /auth/access-keys/{id}` valem só sobre as chaves da
   própria pessoa; a de outra responde como um id que não existe. O comando das chaves de dispositivo não alcança as de acesso.
3. **Alcance numa lista fechada.** `ACCESS_KEY_ROUTES` (`@repo/contracts/access-key`) traz exatamente as rotas da API que as
   ferramentas do MCP do app chamam. O auth a confere antes de repassar, no caminho que a API vai receber, e a API a confere
   de novo na rota declarada. Rota nova nasce fora. Um teste percorre as rotas da API, outro chama cada ferramenta do MCP e
   falha com rota fora da lista ou com rota da lista que ninguém chama. Ficam de fora apagar, criar conversa e execução,
   configuração do agente, conexões, conta, papéis, gestão de chaves e administração.
4. **O papel da pessoa, a cada pedido.** A chave não tem permissões próprias. Ela age sempre como a dona: o `userId` do corpo
   não é lido, e o cabeçalho de execução (`x-braid-run-id`) que o cliente mandar é descartado.
5. **A API sabe a credencial.** O auth a diz no crachá que assina em cada pedido (campo `crd`, [ADR 0070](./0070-saem-os-segredos-combinados.md);
   antes era o cabeçalho `x-auth-credential`): `session`, `access-key`, `device-key`, `share-link` ou `run-token`. Fora
   da lista, a chave de acesso é `403`: toda outra rota exige sessão. Uma rota que também não pode aceitar um chamador interno
   sem cabeçalho (o Vault, spec #435) exige `credential === "session"`. Só a sessão leva também o papel: `adm: true` no crachá
   (antes `x-auth-admin: true`) quando a pessoa cobre o super-admin inteiro, conferido a cada pedido (#488). A chave de acesso de quem administra é pessoa
   comum para a API, assim como o link da agenda, a chave de dispositivo e o chamador interno.
6. **Limites no mecanismo do login** (`rate_limit_buckets`), com os números em `SECURITY_POLICY`: 10 criações por hora por
   pessoa; 30 tentativas com chave ruim em 15 minutos por origem, depois `429` com `Retry-After`. Só a falha conta: atrás de
   um proxy todos têm o mesmo endereço, e uma chave válida não pode parar por causa das tentativas de outra pessoa. Adivinhar
   uma chave de 256 bits não depende deste limite.
7. **O MCP do app atrás do auth.** O caminho público é `agente → auth → MCP → auth → API`, em `api.<domínio>/mcp`
   (#464). Em `/mcp` só a chave de acesso entra: sessão, link da agenda e chave de dispositivo não. O auth confere a chave e
   repassa ao MCP uma lista fechada de cabeçalhos, com a própria chave; o MCP não a confere, só chama a API de volta pelo
   auth com ela, que confere de novo e põe a identidade. Assim a revogação vale no meio de uma conversa e o MCP não ganha
   segredo nem Ingress. O corpo de `/mcp` e das rotas de escrita que as ferramentas usam tem no auth o mesmo teto do MCP
   (256 KB); como o teto é aplicado antes de saber a credencial, vale também para a sessão nessas rotas. Ligar um agente:
   `docs/runbook/mcp.md`.

## Consequências

- Revogar, vencer, suspender a pessoa ou tirar o papel vale no pedido seguinte.
- Uma ferramenta nova do MCP que chame rota nova só funciona com a chave depois de a rota entrar na lista, na revisão.
- A chave não renomeia nem edita a descrição de um projeto, porque nenhuma ferramenta faz isso.
- O MCP ainda atende o agente do app pelo caminho antigo (segredo da instalação e token do worker, ADR 0053), que sai no
  fim da spec #431.
- O schema do auth vai para a versão 14 (migration `0005`), que reconstrói `device_keys` e `rate_limit_buckets` com as linhas
  que já existiam.

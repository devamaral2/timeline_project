---
status: accepted
date: 2026-12-23
---

# O box só sai para uma lista de destinos

Ticket #543, spec #534. Emenda a [ADR 0057](./0057-um-box-por-usuario.md), que dizia que o box sai para "o DNS e a internet
pública".

## Contexto

O box é tratado como não confiável: roda comandos escritos por um modelo que lê páginas, e-mails e repositórios. Com a internet
inteira aberta, um comando ou uma página levava qualquer arquivo do volume para qualquer endereço. Uma `NetworkPolicy` filtra por
endereço, e não por nome, e um nome consultado no DNS já é uma saída.

## Decisão

1. **Do box só se chega a um proxy de saída** (`egress-proxy`), em Deployment próprio no namespace `braid-boxes`, sem conta de
   serviço, sem volume e sem segredo, com as restrições dos outros pods. Usa a imagem do `box-controller`, com outra entrada
   (`apps/box-controller/src/egress-proxy.ts`), e o `@repo/runtime/filter-proxy` do #542.
2. **O proxy aceita só `CONNECT` na porta 443, para nomes de uma lista.** O nome é conferido na lista antes de qualquer consulta
   ao DNS; resolvido uma vez, um endereço interno, de loopback, link-local ou de metadados recusa o destino, e a conexão vai ao
   endereço conferido. A recusa é um `403` que diz o nome e onde a lista muda.
3. **A lista é configuração**: `EGRESS_ALLOWED_HOSTS` do `egress-proxy` em `ops/production/box-controller.yaml`, com nomes exatos
   e sufixos começados por ponto. Não há `*`. Padrão: registro do npm, PyPI, GitHub (com os domínios de download, raw e o dos estilos das páginas) e o auth
   do próprio Braid, por onde o box lê as chaves públicas.
4. **O box não consulta DNS** (`dnsPolicy: None`, e a política de rede não tem regra para a porta 53). Recebe o proxy pelo
   `ClusterIP` fixo do Service, na variável `AGENT_BOX_EGRESS_PROXY` que o controlador põe no pod.
5. **Tudo no box usa o proxy sem configuração da pessoa**: o terminal recebe `HTTP_PROXY` e `HTTPS_PROXY` nas duas grafias, as do
   npm e do pnpm e o `NODE_USE_ENV_PROXY`; o processo do box, o mesmo para buscar o JWKS; o filtro local do navegador se encadeia
   no proxy, sem resolver nomes.
6. **O modo local e o `compose.yaml` continuam sem proxy**: lá o box sai como a máquina sai.

## Consequências

- O navegador da tela do box em produção também só abre o que está na lista (consequência aceita na spec); a busca pela barra de
  endereço não funciona.
- `http` sem TLS, `ssh` (inclusive `git@github.com:`), outras portas e WebSocket fora da 443 não saem. Ferramentas que ignoram as
  variáveis de proxy não saem. Quem precisa de outro nome (um registro privado, `nodejs.org` para compilar um módulo nativo) o
  acrescenta à lista.
- **A lista não impede mandar dados para os próprios destinos dela**: um `git push` para um repositório de outra pessoa no GitHub,
  ou uma publicação no npm, com uma credencial trazida pelo atacante, continuam possíveis. Vale o mesmo para uma CDN que atenda
  outro site pelo mesmo endereço (o proxy não lê o TLS, então não confere o SNI nem o `Host`).
- O proxy é um só para todos os boxes: um box que abra conexões demais atrapalha os outros, até o limite do pod.
- Sem o proxy no ar, os boxes ficam sem saída nenhuma, inclusive para as chaves do auth: a release avisa.
- A tentativa recusada fica no log do `egress-proxy`, com o nome.

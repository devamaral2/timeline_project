---
status: accepted
date: 2026-12-21
supersedes: [0055]
---

# Vault com par de chaves: a API só cifra, e só o worker abre

> **Atualização (ADR 0098, 27/12/2026):** a decisão 6 dizia que a pessoa não informa endereço de serviço. Nos **Outros provedores**, de
> Conexões, ela informa: o nome da chave é o id do provedor, o endereço não muda depois de salvo e o worker o confere a cada pedido. Os
> serviços da lista e os provedores do catálogo seguem com endereço fixo.

Substitui a [ADR 0055](./0055-vault-chaves-da-pessoa-cifradas-no-banco.md) (spec #435). Não valem mais: a chave mestra
única `VAULT_MASTER_KEY`, o trecho cifrado com o começo e o final da chave, a conferência dentro da API e a chave do
ambiente como alternativa.

## Contexto

Cada pessoa usa as próprias chaves de IA e de serviços, sem depender do dono da instalação. A chave precisa ser usada sem a
pessoa presente (uma tarefa agendada dispara de madrugada, ADR 0036), o que exclui o cofre que só a senha dela abre. Com uma
chave mestra simétrica, o processo que grava (a API, que atende a internet) também consegue ler tudo o que já foi gravado.
Com um par de chaves, ele não consegue.

## Decisão

1. **Um par de chaves X25519, com versão.** A pública (`VAULT_PUBLIC_KEY`) não é segredo; fica no Environment da API
   (`api_prod` e `api_dev`), e o `secrets:push` a entrega a ela num ConfigMap, então a API **só cifra**. A privada
   (`VAULT_PRIVATE_KEY`) é segredo, fica no Environment do worker (`worker_prod` e `worker_dev`) e **só o worker a recebe**: ele
   é o único que abre. Não há outra chave que abra, nem caminho que a devolva a uma tela.
2. **O esquema é a HPKE da [RFC 9180](https://www.rfc-editor.org/rfc/rfc9180), modo base**: DHKEM(X25519, HKDF-SHA256),
   HKDF-SHA256 e AES-256-GCM, uma mensagem por encapsulamento, sobre o `node:crypto`. O KEM é o `crypto.encapsulate` /
   `crypto.decapsulate` do Node (24.7 ou mais novo, com OpenSSL 3.2 ou mais novo) e a cifra é a AES-GCM dele. O Node não
   traz o agendamento de chaves da HPKE, então o `LabeledExtract` e o `LabeledExpand` da RFC estão no pacote, conferidos
   contra o vetor de teste oficial. Nada de esquema próprio nem de dependência nova.
3. **O texto cifrado é ligado à pessoa, ao nome e à versão do par**: o dado autenticado é o JSON
   `[versão, user_id, nome]` e o `info` da HPKE é `braid.vault.v1`. Copiado para outra pessoa ou para outro nome, não abre.
   Quem abre tira a pessoa e o nome da linha que pediu, nunca do texto cifrado.
4. **A cifra mora num pacote puro, `packages/vault`**, sem banco, rede, `@repo/domain`, `@repo/agents` nem pi, com duas
   entradas: `@repo/vault/seal` (cifrar) e `@repo/vault/open` (abrir). O `test/arquitetura` garante que a API só importa a de
   cifrar e não cita `VAULT_PRIVATE_KEY`, e que a de cifrar não carrega a de abrir.
5. **Formato das variáveis.** `VAULT_PUBLIC_KEY` é `vN:<SPKI em base64url>`. `VAULT_PRIVATE_KEY` é `vN:<PKCS8 em base64url>`
   e, durante uma troca, `atual,anterior` (duas versões diferentes, a atual primeiro). `pnpm vault:keygen` gera o par: mostra
   a pública e grava a privada num arquivo novo, legível só pelo dono, fora de qualquer repositório git
   (`~/.braid/vault/vault-private-vN.key`, ou o `--out`; `--version N` numa troca). A privada nunca vai para a tela.
   O primeiro par de cada ambiente vem de `pnpm vault:setup`, que grava a pública no `api_*` e a privada no `worker_*`, sem
   arquivo, e nunca troca uma privada que já existe.
6. **O que se guarda** no `app.db`: pessoa, nome, versão do par, o `enc` da HPKE (32 bytes), o texto cifrado com a etiqueta
   do GCM, os **4 últimos caracteres em claro**, a situação (conferindo, válida, recusada) e as datas. Os 4 caracteres são
   para a pessoa saber qual chave está salva; uma chave com menos de 20 caracteres não mostra nenhum. O nome vem de uma
   lista no código (os provedores de modelos, `composio`, `exa`, `firecrawl`, `github` e `ai-memory`), e cada nome tem um
   endereço fixo: a pessoa não informa endereço de serviço.
7. **A chave só entra.** Listar, salvar e apagar exigem sessão; chave de acesso, chave de dispositivo, token de execução e
   link da agenda não entram. A pessoa é a que o auth conferiu, nunca um campo do pedido. Nenhuma resposta traz a chave.
8. **A conferência é do worker.** A API cifra assim que recebe, grava e enfileira; o worker abre e faz a chamada mais barata
   do serviço. A chave nova só substitui a anterior depois de aceita. Há limite de gravações por pessoa por hora.
9. **Não há chave do ambiente como alternativa, para ninguém**, nem para o dono. Sem chave no Vault, o serviço fica de fora
   para aquela pessoa. O uso grátis e a escolha do modelo são da spec #434.
10. **Durante a execução**, o worker abre só as chaves da pessoa dona dela, mantém o valor em memória pelo tempo do uso e
    nunca o passa a variável de ambiente, linha de comando, processo filho, instrução do modelo ou ao computador da pessoa.
    Uma máscara remove o valor antes de gravar ou exibir qualquer coisa. Um serviço que recusa a chave a marca como recusada.
11. **A chave do Composio é de cada pessoa** (nome `composio`): a instalação deixa de ter a sua (`COMPOSIO_API_KEY`), que
    dava a quem a obtivesse as contas de todo mundo. Sem a chave, Conexões pede a chave na própria tela ([ADR 0094](./0094-provedores-e-o-unico-lugar-das-chaves.md)); o catálogo,
    as contas e as ferramentas são lidos com a chave de quem pede ou de quem é dono da execução. Quem já ligou contas no
    projeto antigo as liga de novo, e apagar as antigas é passo do dono. O mesmo vale para o ai-memory: o endereço é da
    instalação e a chave é de cada pessoa.
12. **Trocar o par sem pedir que as pessoas salvem de novo**: a API passa a cifrar com a pública nova; o worker recebe a
    privada nova e a anterior, recifra as linhas (só as que não mudaram desde a leitura) e informa quando a anterior pode
    sair. Versão que o chaveiro não tem é um erro próprio, que aparece no log, e não é "sem chave". A ordem da troca está no
    [runbook](../runbook/onepassword.md#trocar-o-par-do-vault).
13. **Sem par configurado**, a tela diz que o vault não está pronto e nada é gravado. O resto do app funciona.
14. **Paridade**: a mesma tela no Android. Desde a [ADR 0094](./0094-provedores-e-o-unico-lugar-das-chaves.md) a tela Vault só mostra as chaves; salvar, trocar e remover é em Provedores.

As decisões 6 a 14 entram pelos tickets #472 a #477, #486 e #487. Até eles entrarem, o caminho atual por variável de
ambiente segue como está.

## Alternativas descartadas

- **Chave mestra simétrica** (a ADR 0055): a API leria tudo o que gravou.
- **Juntar `diffieHellman`, HKDF e AES-GCM com rótulos próprios**: funcionaria, mas seria um esquema sem especificação nem
  vetor de teste.
- **Uma biblioteca pronta (JWE, libsodium)**: dependência nova para o que o Node já traz.
- **Cofre dedicado** (OpenBao, Infisical): mais um serviço para operar; se cai, nenhum agente roda.

## Consequências e limites

- Uma cópia do `app.db`, ou um backup sem a chave privada, não revela chave nenhuma além dos 4 últimos caracteres.
- **A API vê a chave em claro no pedido de salvar**, antes de cifrar. Uma API comprometida captura as que forem salvas dali em
  diante, mas não lê as já guardadas.
- **A separação só vale com API e worker em contêineres diferentes** (spec #430). No mesmo contêiner, ou no mesmo
  `.env.local` de desenvolvimento, a privada está ao alcance do processo da API.
- Quem tem o banco **e** a chave privada (quem administra o servidor ou o cofre dos segredos) consegue abrir tudo. O app não
  oferece caminho para isso, mas a cifra não protege desse acesso.
- **A cifra não autentica quem cifrou** (modo base): quem escreve no banco e conhece a pública consegue trocar a chave de uma
  pessoa por outra, e as execuções dela passariam a usar a conta de quem trocou.
- Perder a chave privada invalida todas as chaves guardadas, e cada pessoa cola a sua de novo. Restaurar um banco de antes de
  uma troca pede a privada anterior de volta, então ela é arquivada antes de sair.
- Fora do escopo: o Claude Code da assinatura (ADR 0037), que usa o login da máquina; as chaves internas da infraestrutura;
  login por assinatura; cofre que só a senha da pessoa abre.

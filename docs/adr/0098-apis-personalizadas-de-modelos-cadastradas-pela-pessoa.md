---
status: accepted
date: 2026-12-27
---

# APIs personalizadas: um provedor de modelos que a pessoa cadastra, atendido pelo pi

Pedido do dono do repo em 27/12/2026: "em provedores devemos ser capazes de criar uma custom api para modelos externos se conectando
ao pi", com os parâmetros dela e a chave no vault. Emenda o item 6 da [ADR 0066](./0066-vault-com-par-de-chaves.md): existe agora um
nome de chave cujo endereço a pessoa informa.

> Nota (28/12/2026): por poucas horas a `main` teve outra versão deste cadastro, em Conexões ("Outros provedores", PR #583, também numerada
> ADR 0098). O dono ficou só com esta, em Provedores. A #583 foi desfeita sem ter ido para produção; a migração dela, a 0042, fica, e a
> 0043 leva a tabela a este formato, com o que já estava cadastrado.

## Contexto

A página Provedores só oferecia o catálogo do pi. Quem tem um serviço próprio ou de terceiros que fala o formato da OpenAI ou da
Anthropic já o usa no pi do computador, por `~/.pi/agent/models.json`, e não tinha como usá-lo no app.

Aceitar um endereço escrito pela pessoa traz dois riscos que o catálogo não tinha: o servidor passa a abrir conexão para onde ela
mandar (SSRF), e uma chave salva para um serviço poderia ser levada a outro só com a troca do endereço.

## Decisão

1. **O cadastro** fica em `custom_providers`, no `app.db`: nome, endereço base, formato (`openai-completions`, `openai-responses` ou
   `anthropic-messages`), se a chave também vai em `Authorization: Bearer` e de 1 a 50 modelos (id, nome, raciocínio, imagens,
   contexto e resposta máxima). São os campos do `models.json` do pi que servem aqui. Até 20 por pessoa. Só a sessão da pessoa cria,
   muda e remove (`/api/ai/custom-providers`); nenhuma ferramenta de agente chega à tabela.
2. **A chave é uma linha do vault como as outras**, com o id do cadastro como nome. O cadastro nunca a contém, e a API recusa um campo
   que pareça uma chave. Remover a API remove a chave dela na mesma transação, e uma chave que chega depois disso não é gravada.
3. **O id é do servidor** (`custom-<nome>-<12 hex>`), não muda quando o nome muda e nunca se repete. É ele o `provider` da escolha de
   modelo, dos agentes e das execuções.
4. **O endereço não muda depois de criado**; o banco recusa. A chave foi salva para aquele endereço. Para usar outro, remove-se a API
   e cria-se de novo, com a chave outra vez.
5. **O endereço é público**: `https`, porta 443, nome de domínio, sem usuário, senha, `?` nem `#`. A API confere a forma; quem confere
   para onde o nome aponta é o worker, **a cada conexão** (`createPublicFetch`, em `packages/agents`): resolve o nome, recusa endereço
   interno e conecta no endereço que acabou de conferir, para um DNS que muda a resposta não trocar o destino. Não segue
   redirecionamento e tem teto de tamanho e de silêncio. O endereço nunca é chamado pela API.
6. **O worker monta o provedor do pi na hora**, com o cadastro da pessoa dona da execução. A resposta máxima pedida é a do cadastro,
   sem o teto de 64 mil tokens dos provedores do catálogo. O catálogo que ela vê é o publicado mais as
   APIs dela, na mesma lista; o de outra pessoa não aparece nem é encontrado.
7. **A conferência da chave usa o primeiro modelo**, que é também o padrão da API. Um 404, um 400 ou uma resposta que o pi não lê é
   `unusable`: não se tenta de novo, e a tela diz na hora o que conferir. Salvar o cadastro corrigido devolve a chave à fila, sem a
   pessoa colar outra vez, também quando era a chave em uso e o serviço a recusou. O resultado de uma conferência que começou com o
   cadastro antigo é descartado.
8. **Roteador e Verificador não usam uma API personalizada**: eles continuam só no OpenRouter.
9. **O token do login de assinatura da Anthropic (`sk-ant-oat…`) é recusado** aqui: ele só vale no programa dela.
10. **Paridade**: a mesma tela no Android.

## O que ficou de fora

- **Cabeçalhos livres.** Um cabeçalho escrito pela pessoa é onde uma segunda chave ficaria guardada às claras. Quem precisar de um
  pede, e ele entra como campo próprio.
- **Rede local, `http` e outra porta.** O worker de produção só sai na 443 para endereço público ([ADR 0086](./0086-cada-pod-so-fala-com-quem-precisa.md)).
  O modelo que roda no computador da pessoa já tem o seu caminho ([ADR 0093](./0093-turno-do-modelo-local-pedido-pelo-web-por-ordens-ao-computador.md)).
- **Importar o `models.json`** e **ler a lista de modelos do serviço** (`GET /models`): cada modelo é escrito à mão.
- **Preço.** Não há custo por token de uma API personalizada: o app não sabe o preço dela.

## Consequências

- O serviço cadastrado recebe o que qualquer provedor de modelo recebe: a conversa, as instruções e os resultados das ferramentas. Quem
  o escolhe é a pessoa, e o que ele faz com isso depende dela com ele (`DATA_HANDLING.md`).
- O modelo de uma API personalizada pode responder o que quiser, inclusive pedir ferramentas. Vale para ele o que vale para todos: as
  travas ficam nas ferramentas, não no modelo.
- Quem usava um modelo de uma API removida vê que o modelo saiu e escolhe outro; o app não troca sozinho.

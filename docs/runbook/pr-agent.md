# PR-Agent: revisão de pull request com IA

O [PR-Agent](https://github.com/The-PR-Agent/pr-agent) (MIT, mantido pela comunidade) comenta nos pull requests com
uma revisão feita por um modelo da Anthropic. Roda como GitHub Action em `.github/workflows/pr-agent.yml`; o
comportamento fica em `.pr_agent.toml`. Convive com o CodeRabbit: os dois comentam, e o PR-Agent é o que este
repositório controla (modelo, instruções, quando roda).

## Ligar

O workflow só age com o secret `ANTHROPIC_API_KEY` no repositório. Sem ele, o job passa e escreve uma nota
("PR Agent desligado"). Uma chave de API da Anthropic, criada para este uso:

```bash
gh secret set ANTHROPIC_API_KEY
```

O `gh` pede o valor sem mostrá-lo. A chave é só do GitHub Actions: não entra no 1Password do app nem em `.env`.
O `.pr_agent.toml` só vale depois de estar na `main` (o PR-Agent lê a configuração da branch padrão).

## O que roda

| Quando | O que acontece |
| --- | --- |
| PR aberto, reaberto ou marcado como pronto (`ready_for_review`) | `/review` automático. Rascunho não roda. |
| Comentário `/review`, `/ask <pergunta>`, `/describe`, `/improve`, `/help` num PR | O comando roda. Só de quem é dono, membro ou colaborador do repositório. |
| Push num PR aberto | Nada (de propósito, pelo custo): comente `/review` quando quiser outra rodada. |

- **Descrição:** não é gerada sozinha (`auto_describe` desligado), porque `/describe` troca o corpo do PR, e o corpo
  tem os `Closes #N`. Se quiser, o comentário `/describe` roda uma vez.
- **Modelo:** `anthropic/claude-sonnet-5-5`, sem modelo de reserva. Mudar é editar o `config.model` do workflow.
- **Idioma e instruções:** `response_language = "pt-BR"` e as regras do repositório (paridade web e mobile, host do
  Auth) em `[pr_reviewer] extra_instructions`. Ficam ignorados lockfile, `skills-lock.json` e as pastas de skills.

## Versão

A Action não usa `@main`: a imagem está fixada por versão e digest (hoje `0.51.0`), porque o job roda com a chave
da Anthropic e permissão de escrever em PRs. Para atualizar, veja a última release em
`https://github.com/The-PR-Agent/pr-agent/releases` e troque o digest no workflow:

```bash
docker buildx imagetools inspect pragent/pr-agent:<versão>-github_action --format '{{.Manifest.Digest}}'
```

## Cuidados

- **Privacidade:** o diff do PR é enviado à Anthropic (o texto do PR e dos comentários também). Não mande para revisão
  um PR com segredo no diff; o próprio PR-Agent não garante filtrar.
- **Forks:** o workflow usa `pull_request`, que não recebe secrets de fork; o job avisa e passa. Se um dia houver PR
  de fork para revisar, rode `/review` num PR da própria branch, ou migre para `pull_request_target` lendo antes o
  guia de segurança do GitHub e a seção "Using with pull_request_target" da documentação do PR-Agent.
- **Custo:** cada `/review` gasta tokens da chave. O limite de gasto fica no console da Anthropic.
- **Configuração por comentário:** `--secao.chave=valor` muda o comportamento de um comando só; credenciais e
  endpoints não mudam por comentário.

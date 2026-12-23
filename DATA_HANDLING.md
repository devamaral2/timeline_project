# Mapa dos dados do Braid

Onde cada dado mora, por quanto tempo fica e para onde sai. As páginas de segurança são
[`SECURITY.md`](./SECURITY.md) (limites aceitos) e
[`docs/fronteiras-de-seguranca.md`](./docs/fronteiras-de-seguranca.md) (fronteiras e testes).

## Onde mora

| Dado | Onde | Quanto tempo | Quem lê |
| --- | --- | --- | --- |
| Tarefas, projetos, artefatos, séries e tipos da pessoa | `app.db` (`api.sqlite`), no volume `api-data` da VPS; em desenvolvimento, `.data/api.sqlite` | Até a pessoa apagar; o backup diário guarda 7 diários/4 semanais/3 mensais | API/worker do Braid, a própria pessoa, o MCP com chave/token dela |
| Execuções, atualizações, conversas, tarefas agendadas e o log/transcrição das execuções | `agents.db` (`agents.sqlite`), no mesmo volume `api-data` | Até a pessoa apagar; conteúdo de fora (resultado de ferramenta que não é do app) é trocado por uma marca depois de 30 dias de execução encerrada; o resto da execução e da conversa fica | API/worker, a própria pessoa |
| Skills e agentes em markdown (`AGENT_FILES_DIR`) | volume `api-data`, pasta `agent-files`; cópia `agent-files.tar` no backup | Até a pessoa editar/apagar; o backup leva | worker (prompt do agente), pessoa, backup |
| Sessões, chaves de assinatura do auth, chaves de dispositivo e de acesso, contadores de limite e auditoria | `auth.sqlite`, no volume `auth-data` | Sessões/janelas curtas conforme a política (`SECURITY_POLICY`); chaves até expirar/revogar; auditoria conforme a limpeza do auth | auth, gateway; a pessoa vê suas chaves de acesso sem o segredo |
| Chaves de provedor e tokens que a pessoa guardou no Vault | linhas cifradas em `app.db` (chaves públicas/privadas do par em `VAULT_PUBLIC_KEY`/`VAULT_PRIVATE_KEY` do worker) | Até a pessoa apagar/trocar; o Vault recifra ao trocar o par | worker (com a privada), API só com a pública no envio; a pessoa |
| Memória de longo prazo dos agentes (ai-memory) | volume `ai-memory-data`, namespace `ai-memory` (wiki em git e SQLite no `/data`) | Até a pessoa apagar/atualizar; entra no backup diário como `ai-memory.tar` | ai-memory e os agentes com a chave desse MCP; a pessoa |
| Arquivos do computador de cada pessoa | volume do computador, namespace `braid-boxes`; `HOME`/workspace próprio por pessoa | Até a pessoa apagar/apagar o computador; **não** entra no backup da VPS | a pessoa, o agente coder da execução dela |
| Configuração, manifests, `env.sh`, versão do k3s e do monitoramento | `/opt/braid` na VPS; dentro do `bundle.tar.gz.enc` do backup | Até mudar; guardado no backup | root/dono |
| Backups | `/opt/braid/backups/<carimbo>/bundle.tar.gz.enc` (+ `.hmac` e `.sha256`), cifrados; cópia opcional em `BACKUP_OFFSITE_DIR` | Retenção diária: 7 diários, 4 semanais, 3 mensais; mais novo e deploy recente nunca saem; cópias antigas não são apagadas pela mudança | root/dono; quem tiver a passphrase |
| Relatórios de deploy e transcrições | `agents.db` (execuções) e, no deploy, a tabela/linha em `agents.db`; o texto do log de deploy tem prazo próprio | O prazo de 30 dias remove o texto de execuções encerradas; `agent_run_logs` não passa pelo sanitizador (limite aceito) | a pessoa, o worker, o pipeline local |
| Credenciais de CI/CD e da VPS | GitHub Secrets/Environment e `/opt/braid/private` (token do 1Password, deploy key, passphrase do backup) | Até rotacionar; **nunca** entram no pacote do backup | o pipeline/GitHub Actions e root na VPS |

O pacote do backup **não leva Secret nem a pasta `/opt/braid/private`**: ele copia os arquivos listados em `backup.sh` e exclui
manifests com `kind: Secret`. A passphrase do backup não está no pacote; fica no gerenciador de senhas e em
`/opt/braid/private/backup-passphrase` (root, 600).

## Para onde os dados saem

Toda linha diz **o que sai**, **quando** (o que precisa estar ligado), se é **opcional** (dá para usar o Braid sem) e se
**passa pelo sanitizador** antes de sair/ficar. "Sanitizador" aqui é `@repo/sanitizer`: recusa padrões de dado sensível
na fala da pessoa e mascara segredos de formato conhecido nos registros, logs e no resumo; ele não classifica qualquer
dado pessoal e não é um DLP completo.

| Destino | O que sai | Quando / opt-in | Passa pelo sanitizador? |
| --- | --- | --- | --- |
| Provedor de modelo da pessoa (Anthropic, OpenAI, OpenRouter ou o configurado no catálogo) | Prompt de sistema, histórico, mensagens, resultados de ferramentas já filtrados e argumentos de ferramentas; a chave é a da pessoa no Vault | Só quando ela pede um turno com um provedor ligado (modelo do chat, escrita, consulta, edição por IA, tarefas agendadas) — opcional quanto ao provedor | A fala que vira pedido é recusada se tiver padrão sensível; os registros/logs/compaction e os resultados de ferramenta gravados passam por máscara de segredo conhecido; o conteúdo externo também passa pela conferência antes de ir ao modelo. O provedor vê o texto que o modelo precisa ver, mascarado só nos padrões conhecidos. |
| OpenRouter com a chave do app (`FREE_MODEL_API_KEY`) | Pedido de roteamento (a mensagem), o sistema do resumo, o texto a conferir da conferência de prompt injection (web, e-mail, MCP, box, Gmail) e imagens capturadas; a configuração pede `data_collection: deny`/`zdr` | Quando o dono configura a chave do app; sem ela a conferência retém o conteúdo externo e o roteador manda ao agente geral; o uso grátis é opcional para a pessoa | O texto da fala já foi checado/recusado pelo sanitizador; o conteúdo externo é o objeto da conferência; segredos de formato conhecido são mascarados no que vai ao modelo e no log |
| Gmail, pelo Composio (serviço externo) | `query`/`maxResults` na busca e `messageId` na leitura; rascunho (destinatário, assunto, corpo, cc/bcc) quando o modelo/usuário pede; o resultado do Gmail volta para a conferência e o modelo | Só numa conversa em que a pessoa escreveu `/email` e com a **chave do Composio dela** no Vault; rascunhar é opcional; enviar não existe no agente | A chave é mascarada; resultados e erros passam pelo sanitizador de segredo conhecido, pela conferência e pela moldura; o conteúdo lido sai do registro de execução encerrada em 30 dias |
| Web, pelo acesso direto da web (`web_read`, `web_search`) | A URL consultada e o texto/query da busca; a resposta volta para a conferência e o modelo | Só no papel `researcher`/`coder` numa conversa sem Gmail e quando o modelo chama a ferramenta; opcional | URL e texto passam pela conferência de conteúdo e pela moldura; segredos de formato conhecido são mascarados no registro; o resultado externo sai do registro em 30 dias |
| MCPs externas configurados em `apps/worker/config/mcp.json` (Exa, Context7, Firecrawl, GitHub, ai-memory) | A consulta e os argumentos da ferramenta; a resposta volta para a conferência e o modelo | Só no papel que declara o servidor, com a chave que a pessoa salvou no Vault (`github`, `exa`, `firecrawl`, `ai-memory`); `context7` é público; opcional | Chamada e resultado passam pela conferência (quando essa origem tem a conferência) e pela moldura; chaves mascaradas; segredo conhecido mascarado no registro; resultado de MCP externo sai em 30 dias |
| Memória ai-memory (`https://memory.braidapp.site/mcp`) | Query/leitura e o conteúdo das páginas que o coder consulta; o servidor guarda a memória em `/data` | Só para o papel `coder` na lista de ferramentas permitidas (só leitura), com token no Vault; opcional | O resultado entra na conferência e na moldura; o backup diário copia o volume |
| Busca de lugares (`photon.komoot.io`) | O texto do lugar/endereço que a pessoa disse ao criar/editar tarefa | Quando a pessoa/agente pede lugar e o serviço está configurado (padrão público; `PLACES_SEARCH_URL` troca); opcional | Passa pelo sanitizador de entrada (texto da pessoa) antes de virar chamada; não envia segredo do Vault |
| Box/computador da pessoa (o worker fala com `box` na rede do cluster) | Comando, arquivo, URL da página, coordenadas de clique, texto lido da tela; o token da execução é assinado pelo auth para aquela pessoa/execução | Só no papel `coder` com o computador ligado; opcional | A saída do terminal/arquivo/navegador passa pela conferência; a tela por imagem também; conteúdo externo sai do registro em 30 dias; o Chromium filtra endereços internos e sai pelo proxy com lista |
| Provedores alcançados pelo box (listados em `EGRESS_ALLOWED_HOSTS`, ex.: npm, PyPI, GitHub, auth) | O que o comando do box/navegador pedir pela porta 443 via proxy; o proxy recusa endereços internos/loopback/link-local/metadados | Só pelo computador da pessoa, com a lista padrão do controlador; o dono estende a lista em `ops/production/box-controller.yaml` | O proxy não lê TLS; passa pela conferência só o texto que volta ao modelo; nada do segredo do Braid vai no pedido |
| Transcrição de YouTube (serviço local `apps/transcriber` e `yt-dlp`) | A URL do vídeo e o pedido de transcrição; o áudio/legenda vem do YouTube | Quando a pessoa manda transcrever um vídeo; opcional; o transcritor local pede o trabalho ao auth | Texto da pessoa sanitizado; o resultado da transcrição passa pela conferência antes de entrar no app; o job e o resultado ficam no banco conforme a retenção |
| Auth, API, MCP e gateway no cluster (rede interna) | Crachá assinado (`x-auth-badge`), token de execução, chave de acesso, sessão, endereço de quem chamou (`cf-connecting-ip`) e o corpo autenticado | Sempre que a pessoa usa qualquer cliente; o endereço real depende de `AUTH_TRUSTED_PROXIES`; o gateway fala com API/MCP | Crachás e tokens são assinados/curtos; chaves aparecem mascaradas nos logs; o corpo da fala é sanitizado na entrada |
| Backup local e destino externo (`BACKUP_OFFSITE_DIR`) | Os três bancos SQLite, `agent-files.tar`, `ai-memory.tar`, manifests/configuração (sem Secrets), cifrados e autenticados (+ `.sha256`/`.hmac`) | A cada deploy e diariamente pelo timer; o destino externo e o webhook de aviso só quando o dono preenche `/opt/braid/backup.env` | Secrets e `private/` ficam fora; a passphrase não vai no pacote; o HMAC é conferido antes de decifrar |
| Webhook de aviso (`BACKUP_ALERT_WEBHOOK`) e registros de deploy/CI | Só o texto curto de falha do backup; no deploy, o SHA/resultado e logs mascarados; o pipeline local publica a `main` | Só se o dono configurar o webhook; o deploy é acionado por ele; opcional | O texto do aviso é montado pelo roteiro (sem conteúdo de banco); o CI não recebe segredos da aplicação |
| Cloudflare e Traefik (borda) | Todo o tráfego HTTPS público (HTML, requisições da API/auth, SSE/WebSocket); a Cloudflare vê o tráfego em TLS, o Traefik só o que o túnel entregar | Sempre que a pessoa acessa pelo domínio público | TLS termina na Cloudflare; o auth/API aplicam cabeçalhos de segurança; o conteúdo das requisições segue as regras acima |
| Logs do processo (stdout/stderr do API, worker, auth, web) | Erros e linhas de auditoria com segredos de formato conhecido mascarados | Sempre; o dono vê os logs do cluster/pipeline | `Logger` mascara segredos conhecidos em API/worker; `agent_run_logs` de deploy não é mascarado (limite aceito); não escreva segredo em log novo |

## O que não sai

- O pacote de backup não sai sozinho da VPS: só vai para `BACKUP_OFFSITE_DIR` se o dono configurar um destino montado
  fora dela (ou copiar manualmente pelo runbook).
- A resposta de uma ferramenta do app não é reenviada como conteúdo de fora: `APP_OWN_TOOLS` fica no app; só registros
  de origem `tool` voltam emoldurados.
- O conteúdo de uma conversa não é usado para treinar modelo; a API pede ao OpenRouter `data_collection: deny`/`zdr` na
  conferência/roteador e o provedor escolhido pela pessoa recebe só o turno necessário.
- Nenhum segredo do cofre ou de `/opt/braid/private` é escrito em `app.db`, `agents.db`, log de execução ou pacote de
  backup.

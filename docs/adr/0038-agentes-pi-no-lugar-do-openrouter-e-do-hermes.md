---
status: accepted
date: 2026-12-08
---

# Agentes pi no lugar do OpenRouter e do Hermes

> Este arquivo reúne as decisões da substituição dos agentes (spec #321). O título é provisório. Cada ticket acrescenta a
> sua seção; esta traz só a da ponte do WhatsApp (ticket #332). Quem juntar as seções, confira antes se outro ticket já
> criou o arquivo.

## Ponte do WhatsApp

### Contexto

O agente de WhatsApp (ticket #333) precisa ler as conversas que chegam ao WhatsApp do dono. O Hermes já faz isso com uma
conexão Baileys; os agentes pi passam a ter a deles. A ponte só lê: guarda o que recebe para a porta `WhatsAppReader` e nunca
envia, marca como lida nem muda presença.

O que o Hermes faz, visto na documentação dele e em `ops/production/hermes.yaml`:

- Um processo Node à parte (a ponte, na porta 3000 do loopback) que o gateway do Hermes inicia. A sessão fica em
  `~/.hermes/platforms/whatsapp/session`, com um token entre o gateway e a ponte.
- O pareamento é feito pelo terminal, com `hermes whatsapp`, que mostra o QR em texto. Desligado pelo celular (logout), é
  preciso parear de novo; o status 405 não é logout e se reconecta com espera de 3 s dobrando até 5 min.
- Não há política de retenção das mensagens (a mídia fica só na memória; guarda as últimas 1000 mensagens enviadas pelo
  próprio Hermes) e não há modo só de leitura documentado.

### Decisão

1. **Onde roda: dentro da API, ligada por `WHATSAPP_BRIDGE=on` (padrão: desligada).** A API é um pod só, em `Recreate`,
   com um escritor SQLite (ADR 0024), então nunca há duas instâncias ao mesmo tempo. Mesmo assim, uma linha de contrato
   (`whatsapp_bridge`: dono da conexão, validade de 60 s, renovada a cada 20 s) garante "uma conexão por ambiente": quem não
   consegue a posse não conecta e o estado diz `other_instance`. A conexão sobe por último e sem segurar a subida, e cai
   primeiro no encerramento. Cada banco de worktree que ligar a ponte é mais um aparelho conectado no celular (o WhatsApp
   limita os aparelhos): em desenvolvimento ela fica desligada.
2. **Estado: `connected`, `disconnected` ou `awaiting_qr`**, com o desde quando e o motivo (`logged_out`,
   `connection_lost`, `other_instance`). Reconexão com espera de 3 s dobrando até 5 min, zerada ao abrir. Um QR que expira
   sem queda anterior não é queda. Eventos de um soquete antigo são ignorados.
3. **A sessão fica na tabela `whatsapp_auth` do `api.sqlite`**, em chave e valor com o `BufferJSON` da Baileys, no volume
   que o `backup.sh` já cobre. Não usamos `useMultiFileAuthState` (a própria Baileys o marca como inadequado para
   produção). Um registro corrompido é erro, não uma sessão nova calada. A sessão é um segredo: quem lê o banco pode agir
   como o aparelho pareado.
4. **Retenção: `WHATSAPP_RETENTION_DAYS`, padrão 7 (de 1 a 30), só texto.** Mídia vira marca (`[imagem]`, `[áudio]`...).
   A poda roda na subida e a cada hora; mensagens mais velhas que o corte nem são guardadas (o histórico que o WhatsApp
   entrega no pareamento é filtrado pelo mesmo corte).
5. **Pareamento pelo app:** `GET /api/ai/whatsapp` (estado e, só quando pede o QR, o desenho em SVG) e
   `POST /api/ai/whatsapp/pairing` (apaga a sessão local e pede QR novo), as duas só para o dono
   (`AGENT_OWNER_USER_ID`; os outros recebem 403 e nunca o QR). O QR é desenhado no servidor, para o segredo do pareamento
   não depender de biblioteca no navegador. No web, o cartão "Ponte do WhatsApp" fica nas Configurações. O pareamento
   sobrevive a reinício e deploy porque a sessão está no banco.
6. **Aviso de queda:** uma tarefa para o dono (`AGENT_OWNER_USER_ID`) com lembrete (`notifyOffsetsMinutes [1]`, começo em
   1 minuto), criada na hora quando o celular desliga o aparelho, ou depois de 10 minutos de queda contínua. Um aviso por
   queda, guardado em `whatsapp_bridge.alert_open` (reiniciar a API no meio da queda não repete) e rearmado quando a conexão
   volta. Se criar a tarefa falha, tenta de novo a cada 5 minutos. A tarefa chega ao Android pelo lembrete que já existe.
7. **Nunca envia.** O soquete que o resto do código enxerga só tem `close()`. Um teste lê o código-fonte da fábrica e
   proíbe `sendMessage`, `relayMessage`, `sendPresenceUpdate`, `presenceSubscribe`, `readMessages`, `sendReceipt(s)`,
   `chatModify`, `updateBlockStatus` e `logout`; a conexão sobe com `markOnlineOnConnect: false` e
   `syncFullHistory: false`. Como a ponte não chama `logout`, o aparelho antigo continua na lista de aparelhos conectados do
   celular depois de "parear de novo" até o dono removê-lo.

### Interface para o ticket #333

`WhatsAppReader` (`apps/api/src/api-core/whatsapp/whatsapp-reader.ts`), exposta em `ApiRuntime.whatsAppReader`:

- `listChats({ since?, limit? })`: conversas com mensagem, da mais recente (padrão 100, máximo 200), cada uma com `id`,
  `name`, `kind` (`direct` ou `group`), `lastMessageAt`, `messageCount` e `link` (`https://wa.me/<número>` só em conversas
  diretas).
- `readChat({ chatId, since?, limit? })`: a conversa e as mensagens em ordem cronológica (padrão 200, máximo 500), ou
  `undefined` se não existe.

O leitor sempre existe (a ponte desligada só deixa o banco vazio). O teste do contrato do leitor é compartilhado
(`testing/whatsapp-reader.contract.ts`) e roda no fake em memória (`InMemoryWhatsAppStore`) e no SQLite.

### Consequências

- Risco de banimento: a Baileys é um protocolo não oficial. A ponte lê e nunca envia, o que reduz o risco e não o elimina.
- O limite de memória da API (768Mi) pode ficar apertado com a Baileys; observe antes de ligar em produção.
- A migração `0019_ponte_do_whatsapp.sql` e a variável `AGENT_OWNER_USER_ID` podem colidir com as de outros tickets da
  spec #321 (migrações do ticket #322, variáveis do #324): renumere e junte ao integrar.
- Android: a tela de pareamento é só do web (`docs/mobile-parity.md`). O celular não lê o QR dele mesmo; o aviso de queda
  chega ao Android como tarefa com lembrete. Um código de pareamento (`requestPairingCode`) é o seguimento possível.
- Ligar em produção exige parear uma vez pelo app; nada disso foi feito com um WhatsApp real neste ticket.

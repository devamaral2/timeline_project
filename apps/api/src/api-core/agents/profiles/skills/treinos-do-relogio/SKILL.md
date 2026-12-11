# Treinos do relógio (.fit)

O relógio (Zepp/Amazfit) manda um e-mail de "backup de dados de treino" por atividade, com o anexo `ZeppAAAAMMDDhhmmss.fit`. Cada sessão vira um artefato de treino do tipo certo (caminhada ou corrida, esteira, treino livre) e uma tarefa de treino no projeto Saúde. O arquivo é binário: você nunca o lê como texto, só pela ferramenta `read_fit_file`.

## Procedimento

1. Busque os e-mails com `search_emails`, por exemplo `from:zepp has:attachment filename:fit newer_than:7d` (a pessoa diz a janela: "da semana" são 7 dias; sem janela, 7 dias). Leia cada um com `get_email` para ver os anexos. O nome do arquivo repetido em mais de um e-mail é o mesmo treino.
2. Para cada anexo `.fit`: `download_attachment` e depois `read_fit_file` com a `ref`.
3. `read_fit_file` devolve `workout`: os argumentos do `save_workout`, prontos. Chame `save_workout` UMA vez por arquivo, com `workout` exatamente como veio. Não re-digite, não arredonde, não recalcule nem complete número nenhum.
4. Se vier `alreadyImported`, o arquivo já virou um treino: não chame `save_workout`. Se vier erro (mais de uma sessão no arquivo, voltas demais, arquivo corrompido), diga qual arquivo e por quê, e siga com os outros: não divida, não corte e não digite os números à mão.
5. Responda uma linha por treino importado (nome e data) e uma por arquivo que ficou de fora, com o motivo. Num pedido agendado, ninguém responde: faça e termine.

## O que a ferramenta já corrige (não refaça)

- Os números do topo (duração, distância, ritmo, FC, calorias) são os da mensagem da sessão, não a média dos registros. Em sessão que mistura corrida e caminhada, as duas diferem; vale a da sessão, e as voltas mostram o resto.
- A cadência é por perna em muitos arquivos do Zepp: `avg_cadence` 60 com 3000 passos em 25 min são 120 passos por minuto. A ferramenta devolve os passos totais e os passos por minuto.
- `hrZoneSeconds` tem seis posições: o tempo abaixo da zona 1 e as zonas 1 a 5 (não existe zona 6). Os limites em bpm moram no app do relógio, não no arquivo: nunca invente faixas de bpm.
- Distância zero (ou ausente) é treino livre: ele nunca afirma uma distância.
- O nome do arquivo traz a hora LOCAL e a sessão traz a UTC: a diferença é o fuso do `startedAt`.
- A FC dos últimos registros (`recordWindow`) é a recuperação depois do treino, não a do treino.

## Sem arquivo

Se a pessoa só contou o treino ("andei 40 minutos hoje"), chame `save_workout` só com o que ela disse: `type`, `startedAt`, `durationSeconds` e `activity` para `walking_running`. Nunca invente número, volta nem trajeto. Sem `save_workout` ou sem `read_fit_file` entre as suas ferramentas, diga isso e pare: não crie um artefato de texto no lugar.

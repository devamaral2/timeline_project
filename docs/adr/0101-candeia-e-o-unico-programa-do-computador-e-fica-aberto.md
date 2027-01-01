---
status: accepted
date: 2026-12-28
---

# O Candeia é o único programa do computador, inicia com ele e fica aberto

Pedido do dono do repo em 28/12/2026: "prefiro que o candeia dê acesso aos modelos locais e às pastas, fica mais fácil para o usuário e
podemos colocar ele para iniciar com a aplicação". Emenda a [ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md) (o computador
está ligado também sem janela) e a [ADR 0102](./0102-pasta-do-computador-aberta-de-longe-como-projeto.md).

## Contexto

O web e o Android chegam às pastas e aos modelos do computador pelo app `candeia`, e só enquanto ele está aberto. Uma página não abre um
programa sozinha, e ter um segundo programa só para isso daria à pessoa duas coisas para instalar e dois computadores na lista.

## Decisão

1. **Um programa só.** Pastas, modelos locais e agentes do computador passam pelo Candeia. Nenhum serviço à parte.
2. **Inicia com o computador.** No primeiro login numa conta, o app instalado grava `~/.config/autostart/candeia.desktop`, que o abre com
   `--background`: sem janela. Sem sessão guardada, mostra a tela de entrar, porque sem ela o computador não está ao alcance.
3. **Fechar a janela não encerra.** Com a opção ligada e a pessoa na conta, fechar esconde a janela, e um aviso do sistema diz isso na
   primeira vez. Ctrl+Q sai. O fim da sessão do sistema não é segurado.
4. **Desligar é da pessoa.** O botão no rodapé da barra lateral liga e desliga os dois comportamentos juntos. Quem diz se está ligado é o
   próprio arquivo de início automático: desligar ou apagar pelo sistema vale, e o app nunca o regrava sozinho.
5. **Uma instância.** Uma trava e um socket em `$XDG_RUNTIME_DIR` fazem a segunda abertura só mostrar a janela da primeira. O socket aceita
   uma palavra, `show`. Se o programa foi atualizado enquanto o antigo estava sem janela e sem turno do Claude Code rodando, o novo toma o lugar.
6. **"Abrir o Candeia" no web.** Na escolha de uma pasta ([ADR 0103](./0103-projetos-e-a-unica-entrada-do-codigo.md)) e em Provedores, sem computador ligado, um link `candeia://open` abre o app, e a lista é
   relida por 30 segundos. Só aparece em Linux de mesa. Qualquer site pode criar um link desses: o app **não lê nada dele**, só mostra a janela.
7. **Rodadas à parte.** `--demo`, a foto da janela e um servidor dado por `CANDEIA_URL` não iniciam com o computador e fecham como antes;
   cada servidor de `CANDEIA_URL` tem a sua instância, para um teste local não cair no app instalado.

## Alternativas recusadas

- **Um serviço sem tela só para isso** (a proposta de "Candeia Modelos", ADR 0100 da branch `local-models`): outro instalador, outra
  credencial e o mesmo computador duas vezes na lista.
- **Ícone na bandeja**: pede mais uma dependência, e nem toda área de trabalho o mostra. O menu e o link já trazem a janela de volta.
- **O link levar servidor, pasta ou comando**: qualquer página poderia mandar no app.

## Consequências

- O Candeia só existe para Linux: Windows e Mac ficam sem pastas nem modelos locais até haver o app neles.
- O app ocupa memória o tempo todo em que a pessoa está na sessão do sistema.
- No login automático, o chaveiro do sistema pode estar trancado: o app abre na tela de entrar.
- Em Wayland o sistema pode só destacar a janela em vez de trazê-la para a frente.

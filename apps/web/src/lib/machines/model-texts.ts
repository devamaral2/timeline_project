import { MACHINE_HEARTBEAT_SECONDS, MACHINE_REQUEST_VALID_SECONDS, type MachineModelFailure, OLLAMA_ERROR_MESSAGES } from "@repo/contracts";

const minutes = MACHINE_HEARTBEAT_SECONDS / 60;
const hours = MACHINE_REQUEST_VALID_SECONDS / 3600;
const MINUTES_TEXT = minutes === 1 ? "1 minuto" : `${minutes} minutos`;
const HOURS_TEXT = hours === 1 ? "1 hora" : `${hours} horas`;

/**
 * Os textos dos modelos que o computador roda (spec #524, ticket #532): a linha "Modelos no computador" da página Provedores e o grupo "No seu computador" do seletor. Sem React nem CSS, para o gerador de fixtures do mobile os importar.
 */
export const COMPUTER_MODEL_TEXTS = {
  /** O nome da linha, que a busca também acha. */
  title: "Modelos no computador",
  /** Palavras que a busca acha na linha, além do nome dela e dos modelos. */
  searchWords: "local baixar",
  /** Sem modelo pronto nem baixando: o que a linha diz ao lado do nome. */
  badgeIdle: "Baixe e rode no seu computador",
  badgeOff: "Computador desligado",
  badgeReady: (count: number, name: string) => (count === 1 ? name : `${count} prontos`),
  badgeDownloading: (percent: number, count: number) => (count === 1 ? `Baixando ${percent}%` : `Baixando ${count} modelos`),

  /** A nota de cima da linha aberta. */
  noteInstall: "Rodam no seu computador e não cobram por pedido. Na primeira vez, o Candeia instala nele um programa pequeno que roda os modelos.",
  noteNoModels: "O computador ainda não informou os modelos. Abra o app Candeia nele e atualize-o, se for preciso.",
  noteOne: (machine: string) => `Rodam no ${machine} e não cobram por pedido.`,
  noteMany: "Rodam nos seus computadores e não cobram por pedido.",

  /** O cabeçalho de cada computador dentro da linha. */
  machineOn: "ligado",
  machineOff: (seen: string) => `desligado, ${seen}`,
  machineHeading: (machine: string, status: string) => `${machine}, ${status}`,
  /** A lista do catálogo, antes de existir computador com modelos. */
  catalogModels: "Modelos para baixar",
  machineModels: (machine: string) => `Modelos no ${machine}`,

  /** O que o modelo pede do computador: o arquivo no disco e a memória. */
  needs: (size: string, ram: number) => `${size} GB no disco, ${ram} GB de RAM recomendados`,
  fit: { good: "Roda bem neste computador", slow: "Fica lento neste computador", no: "Não cabe na memória livre agora" },
  statusDownloading: (done: string, size: string, percent: number) => `Baixando ${done} de ${size} GB, ${percent}%`,
  statusReady: "Pronto para usar na conversa",

  download: "Baixar",
  downloadLabel: (name: string, size: string, machine: string | null) => `Baixar o ${name}, ${size} GB${machine ? `, no ${machine}` : ""}`,
  stopLabel: (name: string, machine: string | null) => `Parar de baixar o ${name}${machine ? ` no ${machine}` : ""}`,
  cancelLabel: (name: string, machine: string | null) => `Cancelar o pedido de baixar o ${name}${machine ? ` no ${machine}` : ""}`,
  stop: "Parar",
  cancelRequest: "Cancelar",
  deleteModel: "Excluir",
  deleteLabel: (name: string, machine: string | null) => `Excluir o ${name}${machine ? ` do ${machine}` : ""}`,
  /** Tirar da lista um modelo do Ollama que não está no disco. */
  dropLabel: (name: string, machine: string | null) => `Tirar o ${name} da lista${machine ? ` do ${machine}` : ""}`,
  deleteQuestion: (name: string) => `Excluir o ${name}?`,
  deleteNote: (size: string, machine: string) => `Libera ${size} GB no disco do ${machine}. Para usar o modelo de novo, será preciso baixá-lo outra vez.`,
  deleteConfirm: "Excluir o modelo",
  deleting: "Excluindo...",
  deleteFailed: "Não foi possível enviar o pedido. O modelo continua no computador: tente de novo.",

  requestDownloadOn: `Pedido enviado. O computador o lê em até ${MINUTES_TEXT}.`,
  requestDownloadOff: `Pedido enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por ${HOURS_TEXT}.`,
  requestStopOn: `Pedido para parar enviado. O computador o lê em até ${MINUTES_TEXT}.`,
  requestStopOff: `Pedido para parar enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por ${HOURS_TEXT}.`,
  requestDeleteOn: `Pedido para excluir enviado. O computador o lê em até ${MINUTES_TEXT}.`,
  requestDeleteOff: `Pedido para excluir enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por ${HOURS_TEXT}.`,

  failure: {
    no_space: "Sem espaço no disco do computador. Libere espaço nele e peça de novo.",
    needs_program:
      "Falta o programa que roda o modelo, e instalá-lo pede o seu ok no computador. Abra o app lá, baixe o modelo e aprove a instalação.",
    does_not_fit: "Este modelo não cabe na memória livre do computador agora. Feche outros programas e tente de novo.",
    failed: "O download falhou. Confira a internet do computador e peça de novo.",
    in_use: "O modelo está respondendo agora e não foi excluído. Espere a resposta terminar e peça de novo.",
  } satisfies Record<MachineModelFailure, string>,

  /** Os avisos do leitor de tela e as falhas do pedido pela API. */
  requested: (name: string) => `Pedido enviado: baixar o ${name}.`,
  stopRequested: (name: string) => `Pedido enviado: parar o ${name}.`,
  deleteRequested: (name: string) => `Pedido enviado: excluir o ${name}.`,
  requestFailed: "Não foi possível enviar o pedido. Confira a internet e tente de novo.",
  requestGone: "Esse computador não tem mais esse modelo na lista dele. A lista foi atualizada.",
  requestDoesNotFit: "Este modelo não cabe na memória livre do computador agora. Feche outros programas e tente de novo.",
  requestLimit: "Este computador já tem modelos demais na lista. Exclua um que você não usa e peça de novo.",

  /** Quando nenhum computador está ligado, a linha oferece pôr o programa neste. */
  installOffer: "Nenhum computador ligado agora.",
  install: "Instalar neste computador",
  installTitle: "Rodar modelos neste computador",
  installFor: (name: string) => `O download do ${name} começa sozinho quando o computador entrar.`,
  installSteps: "Abra um terminal neste computador, cole o comando e aperte Enter. Ele instala um programa pequeno na sua pasta de usuário, sem pedir senha de administrador.",
  installSystems: "Por enquanto, só em Linux de 64 bits.",
  installCode: (minutes: number) => `O comando serve uma vez, por ${minutes} minutos. Não o mostre a ninguém: ele liga um computador à sua conta.`,
  installCopy: "Copiar o comando de instalar",
  installWaiting: "Esperando este computador entrar...",
  /** Instalar de novo onde o programa ja roda (e assim que ele se atualiza): o computador nao "entra", so continua na lista. */
  installAgain: "Se ele já está na lista, feche esta janela quando o terminal disser \"Pronto\".",
  installExpired: "O comando venceu.",
  installRenew: "Gerar outro comando",
  installLoading: "Gerando o comando...",
  installFailed: "Não foi possível gerar o comando. Confira a internet e tente de novo.",
  installClose: "Fechar",
  installed: (machine: string) => `${machine} entrou na sua conta.`,

  /** A busca de outros modelos na biblioteca do Ollama. */
  ollamaSearch: "Procurar outros modelos no Ollama",
  ollamaPlaceholder: "Nome ou assunto, em inglês",
  ollamaClear: "Limpar a busca no Ollama",
  ollamaResults: "Modelos do Ollama",
  ollamaSearching: "Procurando...",
  ollamaNone: "O Ollama não tem modelo com essas palavras.",
  ollamaFailed: OLLAMA_ERROR_MESSAGES.ollama_unavailable,
  ollamaErrors: OLLAMA_ERROR_MESSAGES,
  ollamaSizes: (sizes: string) => `Versões ${sizes}`,
  ollamaDownloads: (count: string) => `${count} downloads`,
  ollamaVersionsOf: (name: string) => `Versões do ${name}`,
  ollamaLoadingVersions: "Lendo as versões...",
  ollamaNoVersions: "Este modelo não tem versão que rode no computador.",
  ollamaMore: (count: number) => `Mostrar as outras ${count} versões`,
  /** Com mais de um computador, em qual baixar. */
  ollamaTarget: "Baixar no",

  /** A aba do seletor de modelo: os modelos que o computador tem e os que ele pode instalar. */
  pickerTitle: "No seu computador",
  pickerStrip: "Computador",
  /** Onde o modelo do computador não se escolhe (o padrão, os agentes): a conversa é quem o escolhe. */
  pickerExplanation: "Escolha estes modelos na conversa: a mensagem vai ao seu computador e a resposta volta aqui. Neste lugar eles só aparecem, para você saber o que há lá.",
  /** Na conversa: a mensagem vai até o computador, que roda o modelo. */
  pickerChoosable: "Estes modelos rodam no seu computador: a mensagem vai até ele e a resposta volta aqui. Só texto, sem arquivos nem ferramentas.",
  /** Quando há modelo que ainda não está no computador. */
  pickerInstall: "Os que ainda não estão instalados se baixam em Provedores, em Modelos no computador.",
  /** Sem nenhum computador com modelos: a aba mostra o que dá para instalar. */
  pickerNeedsApp: "Estes modelos rodam no seu computador. Baixe um em Provedores, em Modelos no computador, e ele passa a aparecer aqui para escolher.",
  pickerOffline: "Desligado: ligue o computador para usar este modelo.",
  pickerToInstall: "para baixar",
  pickerDownloading: (percent: number) => `baixando, ${percent}%`,
  pickerDetail: (size: string, machine: string | null, off: boolean, state: string | null) =>
    `${size} GB${machine ? `, no ${machine}` : ""}${off ? ", desligado" : ""}${state ? `, ${state}` : ""}`,
} as const;

/** O arquivo ou o backup nao existe na pasta (ou nao e um arquivo que a pasta acompanha). */
export class AgentFileNotFoundError extends Error {
  constructor(what: string) {
    super(`Arquivo ou backup não encontrado: ${what}`);
    this.name = "AgentFileNotFoundError";
  }
}

/** O pedido de escrita ou de leitura nao serve: caminho fora da pasta, arquivo grande demais, texto que perde o cabecalho. */
export class AgentFileInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentFileInputError";
  }
}

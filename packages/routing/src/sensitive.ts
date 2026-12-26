/**
 * A roteadora deu o rotulo `SENSIVEL`: ela para aqui e o worker falha a execucao com `sensitive_data`, sem nova tentativa.
 * Os valores de forma fixa (cartao, CPF, chaves, senha dita na frase) nem chegam a ela: o sanitizador (`@repo/sanitizer`,
 * #446) recusa antes, no worker. A roteadora nao diz o tipo do dado.
 */
export class SensitiveDataError extends Error {
  constructor() {
    super("sensitive_data: the request carries a sensitive value");
    this.name = "SensitiveDataError";
  }
}

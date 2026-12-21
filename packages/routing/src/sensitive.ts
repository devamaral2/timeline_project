/**
 * O Bonsai de entrada deu o rotulo `SENSIVEL`: a roteadora para aqui e o worker falha a execucao com `sensitive_data`, sem
 * nova tentativa. Os valores de forma fixa (cartao, CPF, chaves, senha dita na frase) nem chegam a ela: o sanitizador
 * (`@repo/sanitizer`, #446) recusa antes, no worker.
 */
export class SensitiveDataError extends Error {
  constructor() {
    super("sensitive_data: the request carries a sensitive value (bonsai)");
    this.name = "SensitiveDataError";
  }
}

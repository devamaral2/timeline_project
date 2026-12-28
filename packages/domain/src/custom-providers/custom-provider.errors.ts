import { CUSTOM_PROVIDER_ERROR_MESSAGES, type CustomProviderErrorCode } from "@repo/contracts";

/** Uma recusa de gravar um provedor da pessoa; a mensagem e a que a tela mostra. */
export class CustomProviderError extends Error {
  constructor(readonly code: CustomProviderErrorCode) {
    super(CUSTOM_PROVIDER_ERROR_MESSAGES[code]);
    this.name = "CustomProviderError";
  }
}

export class CustomProviderNotFoundError extends Error {
  constructor() {
    super("Provedor não encontrado.");
    this.name = "CustomProviderNotFoundError";
  }
}

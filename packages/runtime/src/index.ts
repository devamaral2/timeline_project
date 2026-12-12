/**
 * O que os processos do backend (a API e o worker) partilham e que nao e dominio nem banco: o logger, o carregamento do
 * `.env` da raiz e o relogio das varreduras de ciclo de vida.
 */
export * from "./lifecycle-sweeper";
export * from "./load-env";
export * from "./logger";

/**
 * O link da agenda: um segredo por usuário que dá leitura, sem login, à agenda e
 * aos artefatos dele (ADR 0027). O gateway Auth valida o segredo e diz à API que
 * quem chama é um visitante.
 */
export const SHARE_TOKEN_HEADER = "x-share-token";
/** Identidade encaminhada pelo gateway: presente só quando quem chama é um visitante. */
export const ACCESS_MODE_HEADER = "x-auth-access";
export const SHARED_ACCESS_MODE = "shared";
/** A página do web que troca o segredo do link (no fragmento da URL) pelo cookie do visitante. */
export const SHARE_LINK_PAGE_PATH = "/compartilhado";

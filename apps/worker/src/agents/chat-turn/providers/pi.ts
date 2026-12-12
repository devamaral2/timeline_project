import type { ProviderTurn } from "../destination";
import { notImplementedProviderTurn } from "../stubs";

/** O turno dos provedores do pi (anthropic, openai, openrouter). Dono: S12. Troque o corpo deste arquivo; nenhum outro precisa mudar. */
export const piProviderTurn: ProviderTurn = notImplementedProviderTurn(["anthropic", "openai", "openrouter"]);

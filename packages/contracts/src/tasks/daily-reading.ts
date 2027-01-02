import type { SavedContentMetadata } from "../artifacts/types/saved-content-data";

/**
 * `POST /api/tasks/daily-reading`: uma página que a pessoa leu, já em markdown.
 * Vira um artefato de página (`web_page`) na tarefa "Leitura diária" do dia, que nasce junto
 * quando ainda não existe.
 */
export interface DailyReadingInput {
  /** O endereço da página, `http` ou `https`. */
  url: string;
  title: string;
  /** O texto da página em markdown (GFM). Imagens e vídeos entram como endereços, nunca como arquivo. */
  markdown: string;
  /** O nome do site, quando a página diz. */
  siteName?: string;
  /** As tags do artefato. Numa página já guardada, somam-se às que ela tem. */
  tags?: string[];
  /** Os metadados do artefato. Numa página já guardada, substituem os que ela tem; ausentes, eles ficam. */
  metadata?: SavedContentMetadata;
}

export interface DailyReadingResult {
  taskId: string;
  artifactId: string;
  /** A tarefa "Leitura diária" do dia nasceu agora. */
  taskCreated: boolean;
  /** `false` quando a página já estava na leitura do dia: o artefato dela foi atualizado, não repetido. */
  artifactCreated: boolean;
}

/**
 * `POST /api/tasks/daily-reading/whatsapp-summary`: o resumo do dia das conversas do WhatsApp, escrito pelo agente
 * (Hermes) a partir do que ele leu no aplicativo. Não é uma página lida: o corpo é o texto em fichas de
 * `docs/summary-cards.md`, com o link de cada conversa, e entra na "Leitura diária" como qualquer outra leitura.
 */
export interface WhatsAppSummaryInput {
  /** O nome do resumo, como "Conversas de hoje". */
  title: string;
  /** O texto em markdown no formato das fichas; sem os grupos `##`, a tela não teria o que montar. */
  markdown: string;
}

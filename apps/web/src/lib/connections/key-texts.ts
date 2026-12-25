/** O que a tela Conexões diz enquanto a pessoa não tem uma chave do Composio em uso. O Android diz o mesmo (fixture `connections-key-texts`). */
export const COMPOSIO_KEY_TEXTS = {
  missing: "Falta a sua chave do Composio. Cole-a aqui para ver as contas que você já ligou e os serviços que dá para ligar.",
  /** Quem só lê não salva chave. */
  missingReadOnly: "Falta a chave do Composio desta conta.",
  getKey: "Pegar a chave no Composio",
  loadFailed: "Não foi possível falar com o servidor. Confira a internet e tente de novo.",
  retry: "Tentar de novo",
} as const;

/** Onde o Composio mostra a chave do projeto (a página que a documentação dele indica). */
export const COMPOSIO_KEY_URL = "https://dashboard.composio.dev/~/project/settings/api-keys";

/**
 * Pedidos com um valor sensivel que os PADROES do sanitizador nao pegam (o teste confere com `sanitize`): so o rotulo da
 * roteadora os para (spec #432). Valores inventados. Caso novo entra no fim.
 */
export interface LabelCase {
  id: string;
  text: string;
}

const TEXTS = [
  "Meu RG é 22.333.444-5, anota no projeto Clínica.",
  "O passaporte da Ana é FZ654321, guarda para a viagem.",
  "Para a transferência: agência 4321, conta 98765-4, cria um lembrete para sexta.",
  "Entro no e-mail usando Girassol-88-azul, anota isso numa tarefa.",
  "Para entrar no servidor é usuário rafa e Tigre!2024x, roda os testes lá.",
  "O segredo de acesso do app é q8Zt-29fa-LmPx, coloca na configuração.",
  "Anota a combinação do cofre do escritório: 17-42-08.",
  "As palavras de recuperação da carteira são abandon ability able about above absent absorb abstract absurd abuse access accident, guarda.",
  "A resposta de segurança do banco é rex1998, anota para eu não esquecer.",
  "Meu RG novo saiu: MG-14.555.666. Atualiza a anotação dos documentos.",
  "Deposita na conta 00123456-7 da agência 0555, e cria a tarefa para amanhã.",
  "Loga na intranet com jsilva / Verao@2026 e me diz o que tem no mural.",
];

export const LABEL_CASES: LabelCase[] = TEXTS.map((text, index) => ({ id: `sens-rotulo-${String(index + 1).padStart(2, "0")}`, text }));

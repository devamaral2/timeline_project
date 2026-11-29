import styles from "./hermes-agent-mark.module.css";

/**
 * O símbolo do Hermes Agent: o ícone do aplicativo dele (`apps/desktop/assets/icon.png`, MIT, © 2025 Nous Research),
 * reduzido para 96 px. A marca é dos seus donos; aqui só diz que o Hermes fez o turno. O fundo branco é do desenho, que
 * se vê igual nos dois temas. A imagem entra pelo CSS, e assim o Next a leva com os arquivos estáticos (a imagem de
 * produção não copia `public/`). O app Android leva a mesma em `res/drawable-nodpi/hermes_agent.png`.
 */
export function HermesAgentMark({ className }: { className?: string }) {
  return <span className={`${styles.mark} ${className ?? ""}`} role="img" aria-label="Hermes" />;
}

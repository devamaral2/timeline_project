import styles from "./computer.module.css";
import type { ControlView } from "./screen-control";

/** O que a página diz sobre a tela ao vivo, conforme quem a controla. */
export function controlText(control: ControlView): string {
  if (control.state === "waiting") return "Esperando o agente terminar a ação em andamento…";
  if (control.state === "controlling") return "Você está no controle. O agente espera até você devolver.";
  if (control.reason === "taken") return "Outra aba assumiu o controle. Aqui é só para ver.";
  if (control.reason === "expired") return "O controle voltou para o agente.";
  return "Ao vivo. É só para ver: toque em Assumir para usar o mouse e o teclado.";
}

export function ScreenControls({ control, onTake, onRelease }: { control: ControlView; onTake: () => void; onRelease: () => void }) {
  if (control.state === "viewing") return <button type="button" className={styles.control} onClick={onTake}>Assumir o controle</button>;
  return (
    <button type="button" className={styles.control} onClick={onRelease}>
      {control.state === "waiting" ? "Cancelar" : "Devolver ao agente"}
    </button>
  );
}

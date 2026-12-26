import { COMPUTER_TEXTS } from "@/lib/computer/texts";
import styles from "./computer.module.css";
import type { ControlView } from "./screen-control";

export function ScreenControls({ control, onTake, onRelease }: { control: ControlView; onTake: () => void; onRelease: () => void }) {
  if (control.state === "viewing") return <button type="button" className={styles.control} onClick={onTake}>{COMPUTER_TEXTS.take}</button>;
  return (
    <button type="button" className={styles.control} onClick={onRelease}>
      {control.state === "waiting" ? COMPUTER_TEXTS.cancelTake : COMPUTER_TEXTS.release}
    </button>
  );
}

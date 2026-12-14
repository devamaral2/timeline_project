import styles from "./threads.module.css";

/** O icone da thread agendada que ainda nao disparou: o quadrado dos icones de status com um relogio, apagado. */
export function ScheduledStatusIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className={styles.scheduledIcon} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <rect x="1" y="1" width="18" height="18" rx="5" />
      <path d="M10 6v4l2.6 1.6" />
    </svg>
  );
}

import styles from "./deploy-detail.module.css";

/**
 * O rodapé do painel do log: a chave "Seguir automaticamente" (um `switch` com estado, que mantém a vista no fim do log)
 * e o botão "Ir para o final", que volta ao fim e religa a chave.
 */
export function DeployLogFooter({ follow, onToggleFollow, onJumpToEnd }: { follow: boolean; onToggleFollow: () => void; onJumpToEnd: () => void }) {
  return (
    <div className={styles.logFoot}>
      <button type="button" role="switch" aria-checked={follow} className={styles.followSwitch} onClick={onToggleFollow}>
        <span className={styles.followTrack} aria-hidden>
          <span className={styles.followThumb} />
        </span>
        Seguir automaticamente
      </button>
      <button type="button" className={styles.jumpToEnd} onClick={onJumpToEnd}>
        Ir para o final
      </button>
    </div>
  );
}

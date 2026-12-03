/** Horas e minutos com a unidade miúda: 7 h 02 min. */
export function Duration({ minutes }: { minutes: number }) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return (
    <>
      {hours ? <>{hours}<small>h</small></> : null}
      {rest || !hours ? <>{hours ? String(rest).padStart(2, "0") : rest}<small>min</small></> : null}
    </>
  );
}

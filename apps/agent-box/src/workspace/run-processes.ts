import { readdirSync, readFileSync, statSync } from "node:fs";

/**
 * O que uma execucao deixa rodando no box, e como se acha de novo. Todo comando do `bash` leva no ambiente a marca da execucao: os
 * filhos a herdam, mesmo os que mudam de grupo ou de sessao (`setsid`, `nohup`), e ela sobrevive a um reinicio do box. Um processo
 * que apague o ambiente e tambem saia do grupo do shell escapa; o box inteiro nao e confiavel (ADR 0057), e o usuario separado para
 * o terminal ficou de fora.
 */
export const RUN_MARKER = "BRAID_BOX_RUN";

/** Quantas passadas se faz atras de quem ainda se multiplicava enquanto era morto. */
const PASSES = 20;

const numericEntries = (): number[] => {
  try {
    return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number);
  } catch {
    return [];
  }
};

/** Os processos com a marca no ambiente (Linux: `/proc/<pid>/environ`). Um zumbi nao tem ambiente, e o proprio box nunca conta. */
function markedProcesses(marker: string): number[] {
  const wanted = `${RUN_MARKER}=${marker}`;
  return numericEntries().filter((pid) => {
    if (pid === process.pid) return false;
    try {
      return readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(wanted);
    } catch {
      // De outro usuario, ou ja saiu.
      return false;
    }
  });
}

/** `SIGKILL` em todo processo da execucao. Sincrono: quando volta, nenhum comando novo dela esta a espera de ser morto. */
export function killMarkedProcesses(marker: string): void {
  for (let pass = 0; pass < PASSES; pass += 1) {
    const found = markedProcesses(marker);
    if (found.length === 0) return;
    for (const pid of found) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Ja saiu.
      }
    }
  }
}

/** Quantos processos e threads o usuario deste processo tem no sistema: a conta que o `ulimit -u` faz. */
export function userTaskCount(): number {
  const uid = process.getuid?.();
  let count = 0;
  for (const pid of numericEntries()) {
    try {
      if (statSync(`/proc/${pid}`).uid !== uid) continue;
      count += Number(/^Threads:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 1);
    } catch {
      // Saiu no meio da contagem.
    }
  }
  return count;
}

import type { MachineDto } from "@repo/contracts";
import { useEffect, useMemo, useState } from "react";
import { listMachines } from "@/lib/api/machines";
import { type ComputerPickerGroup, computerPickerGroup } from "./models";

/**
 * Os modelos prontos dos computadores da pessoa, para o grupo "No seu computador" do seletor (ticket #532). Lê uma vez ao abrir. `choosable` é o seletor da conversa, onde o modelo de um computador ligado se escolhe (ADR 0093). Se
 * a leitura falha (rede, visitante, sessão), o seletor segue sem o grupo: os modelos do computador são só informação, e o resto
 * da folha não depende deles.
 */
export function useComputerPicker(choosable = false): ComputerPickerGroup | null {
  const [machines, setMachines] = useState<readonly MachineDto[]>([]);
  useEffect(() => {
    let mounted = true;
    listMachines().then(
      (read) => { if (mounted) setMachines(read.machines); },
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, []);
  return useMemo(() => computerPickerGroup(machines, choosable), [machines, choosable]);
}

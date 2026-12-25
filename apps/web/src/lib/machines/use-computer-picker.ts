import type { MachinesDto } from "@repo/contracts";
import { useEffect, useMemo, useState } from "react";
import { listMachines } from "@/lib/api/machines";
import { type ComputerPickerGroup, computerPickerGroup } from "./models";

/**
 * Os modelos que os computadores da pessoa têm ou podem instalar, para a aba "Computador" do seletor (ticket #532). Lê uma vez ao
 * abrir. `choosable` é o seletor da conversa, onde o modelo instalado num computador ligado se escolhe (ADR 0093). Se a leitura
 * falha (rede, visitante, sessão), o seletor segue sem a aba: o resto da folha não depende dela.
 */
export function useComputerPicker(choosable = false): ComputerPickerGroup | null {
  const [read, setRead] = useState<Pick<MachinesDto, "machines" | "catalog"> | null>(null);
  useEffect(() => {
    let mounted = true;
    listMachines().then(
      (answer) => { if (mounted) setRead(answer); },
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, []);
  return useMemo(() => read && computerPickerGroup(read.machines, read.catalog, choosable), [read, choosable]);
}

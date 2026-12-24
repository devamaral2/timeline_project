import { useEffect, useState } from "react";
import { listMachines } from "@/lib/api/machines";
import { type ComputerPickerGroup, computerPickerGroup } from "./models";

/**
 * Os modelos prontos dos computadores da pessoa, para o grupo "No seu computador" do seletor (ticket #532). Lê uma vez ao abrir. Se
 * a leitura falha (rede, visitante, sessão), o seletor segue sem o grupo: os modelos do computador são só informação, e o resto
 * da folha não depende deles.
 */
export function useComputerPicker(): ComputerPickerGroup | null {
  const [group, setGroup] = useState<ComputerPickerGroup | null>(null);
  useEffect(() => {
    let mounted = true;
    listMachines().then(
      ({ machines }) => { if (mounted) setGroup(computerPickerGroup(machines)); },
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, []);
  return group;
}

import { hostname, userInfo } from "node:os";
import { MAX_MACHINE_NAME } from "@repo/contracts";

/** Distingue este programa do app Candeia do mesmo computador, que aparece na lista com o nome puro. */
const SUFFIX = " (modelos)";
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/** O nome que a pessoa le na lista: o do computador, sem o dominio nem o nome de usuario dela (como `MachineReporter::nameFor`). */
export function machineName(host = hostname(), user = userInfo().username): string {
  const name = user.trim();
  // Um nome curto so sai como palavra inteira: tirar "al" de "arch-laptop" so o estragaria.
  const mine = name.length >= 3 ? new RegExp(escaped(name), "gi") : new RegExp(`(?<=^|[-_. ])${escaped(name)}(?=$|[-_. ])`, "gi");
  const bare = (name ? host.replace(mine, "") : host).split(".").find(Boolean) ?? "";
  const clean = bare.replace(/[^\p{L}\p{N} _()'’-]/gu, " ").replace(/[\s_-]{2,}/g, " ").replace(/^[^\p{L}\p{N}]+/u, "").slice(0, MAX_MACHINE_NAME - SUFFIX.length).replace(/[-_. ]+$/, "");
  return `${clean || "Meu computador"}${SUFFIX}`;
}

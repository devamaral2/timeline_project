import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type MachineModelFit, MODEL_MEMORY_OVERHEAD_BYTES } from "@repo/contracts";

/** A memoria do computador, em bytes; `null` no que nao deu para medir. A conta e a mesma do app Candeia (`modelfit.cpp`). */
export interface Memory {
  ramTotal: number | null;
  ramAvailable: number | null;
  gpuTotal: number | null;
  gpuFree: number | null;
}

const MIB = 1024 * 1024;
const GPU_HEADROOM = 256 * MIB;
const RAM_HEADROOM = 1024 * MIB;
/** Ate aqui o processador sozinho responde num ritmo bom. */
const CPU_GOOD_BYTES = 3 * 1024 * MIB;

export function judgeFit(bytes: number, memory: Memory): MachineModelFit {
  const need = bytes + MODEL_MEMORY_OVERHEAD_BYTES;
  const hasGpu = (memory.gpuTotal ?? 0) > 0;
  if (hasGpu && need + GPU_HEADROOM <= Math.min(memory.gpuFree ?? Number.POSITIVE_INFINITY, memory.gpuTotal ?? 0)) return "good";
  const ram = memory.ramAvailable ?? memory.ramTotal;
  if (ram === null) return "slow"; // nada com que comparar: nao se diz "nao cabe" por palpite
  if (need + RAM_HEADROOM > ram) return "no";
  return !hasGpu && bytes <= CPU_GOOD_BYTES ? "good" : "slow";
}

const number = async (path: string): Promise<number | null> => {
  const text = await readFile(path, "utf8").catch(() => "");
  return /^\d+\s*$/.test(text) ? Number(text) : null;
};

/** O que o sistema diz: a memoria comum e a de video que o driver da AMD publica. A das outras placas, so o `llama-server` sabe. */
export async function measureMemory(meminfo = "/proc/meminfo", drm = "/sys/class/drm"): Promise<Memory> {
  const text = await readFile(meminfo, "utf8").catch(() => "");
  const line = (name: string): number | null => {
    const kilobytes = new RegExp(`^${name}:\\s+(\\d+)\\s*kB`, "m").exec(text)?.[1];
    return kilobytes === undefined ? null : Number(kilobytes) * 1024;
  };
  const memory: Memory = { ramTotal: line("MemTotal"), ramAvailable: line("MemAvailable"), gpuTotal: null, gpuFree: null };
  for (const card of (await readdir(drm).catch(() => [])).filter((name) => /^card\d+$/.test(name))) {
    const total = await number(join(drm, card, "device/mem_info_vram_total"));
    if (!total || total <= (memory.gpuTotal ?? 0)) continue;
    const used = await number(join(drm, card, "device/mem_info_vram_used"));
    memory.gpuTotal = total;
    memory.gpuFree = used !== null && used <= total ? total - used : null;
  }
  return memory;
}

/** A maior placa que `llama-server --list-devices` lista ("Vulkan0: AMD Radeon (8192 MiB, 7000 MiB free)"), sobre o que o sistema disse. */
export function withDevices(memory: Memory, devices: string): Memory {
  let best: { total: number; free: number } | null = null;
  for (const match of devices.matchAll(/^\s*([A-Za-z0-9_]+):.*\((\d+) MiB, (\d+) MiB free\)\s*$/gm)) {
    const total = Number(match[2]) * MIB;
    if (/^cpu/i.test(match[1] ?? "") || total <= (best?.total ?? 0)) continue;
    best = { total, free: Math.min(total, Number(match[3]) * MIB) };
  }
  return best ? { ...memory, gpuTotal: best.total, gpuFree: best.free } : memory;
}

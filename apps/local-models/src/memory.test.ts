import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { judgeFit, type Memory, measureMemory, withDevices } from "./memory";
import { temporaryFolder } from "./testing/fakes";

const GIB = 1024 ** 3;
const memory = (ram: number | null, gpu: number | null = null, free: number | null = gpu): Memory => ({
  ramTotal: ram && ram * GIB, ramAvailable: ram && ram * GIB, gpuTotal: gpu && gpu * GIB, gpuFree: free && free * GIB,
});

describe("o modelo cabe neste computador?", () => {
  it.each([
    ["na placa com folga", 5, memory(16, 12), "good"],
    ["não na placa ocupada, mas na memória comum", 5, memory(32, 12, 4), "slow"],
    ["pequeno, só no processador", 2, memory(16), "good"],
    ["grande, só no processador", 8, memory(32), "slow"],
    ["em lugar nenhum", 40, memory(16, 8), "no"],
    ["sem medida nenhuma, não se diz que não cabe", 40, memory(null), "slow"],
  ] as const)("%s", (_case, gibibytes, available, fit) => {
    expect(judgeFit(gibibytes * GIB, available)).toBe(fit);
  });
});

describe("a medida da memória", () => {
  let folder: Awaited<ReturnType<typeof temporaryFolder>>;
  beforeEach(async () => {
    folder = await temporaryFolder();
  });
  afterEach(() => folder.remove());

  it("lê a memória comum e a da maior placa da AMD", async () => {
    await writeFile(join(folder.path, "meminfo"), "MemTotal:       32000000 kB\nMemFree: 1 kB\nMemAvailable:   20000000 kB\n");
    for (const [card, total] of [["card0", 2 * GIB], ["card1", 8 * GIB], ["card1-DP-1", 99 * GIB]] as const) {
      await mkdir(join(folder.path, "drm", card, "device"), { recursive: true });
      await writeFile(join(folder.path, "drm", card, "device/mem_info_vram_total"), `${total}\n`);
      await writeFile(join(folder.path, "drm", card, "device/mem_info_vram_used"), `${GIB}\n`);
    }
    expect(await measureMemory(join(folder.path, "meminfo"), join(folder.path, "drm"))).toEqual({
      ramTotal: 32_000_000 * 1024, ramAvailable: 20_000_000 * 1024, gpuTotal: 8 * GIB, gpuFree: 7 * GIB,
    });
  });

  it("a placa que o llama-server lista vale mais, e o processador não é placa", () => {
    const listed = withDevices(memory(16), "Available devices:\n  Vulkan0: NVIDIA GeForce (R) 4070 (12288 MiB, 11264 MiB free)\n  CPU0: Ryzen (64000 MiB, 60000 MiB free)\n");
    expect(listed).toMatchObject({ gpuTotal: 12 * GIB, gpuFree: 11 * GIB });
    expect(withDevices(memory(16, 8), "Available devices:\n")).toEqual(memory(16, 8));
  });
});

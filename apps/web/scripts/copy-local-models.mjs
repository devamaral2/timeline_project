// O programa que roda os modelos locais e o instalador dele (`apps/local-models`, ADR 0098), servidos como arquivos em /local-models.
import { cp } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const from = fileURLToPath(new URL("../../local-models/dist", import.meta.url));
const to = fileURLToPath(new URL("../public/local-models", import.meta.url));
await cp(from, to, { recursive: true });

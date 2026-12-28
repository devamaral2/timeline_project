import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listen, sha256, temporaryFolder } from "./testing/fakes";

const PROGRAM = `require("node:fs").appendFileSync(process.env.HOME + "/chamadas", process.argv.slice(2).join(" ") + "\\n");\nif (process.argv.includes("codigo-vencido")) process.exit(1);\n`;
const NODE_VERSION = "v24.24.0";

describe("install.sh", () => {
  let folder: Awaited<ReturnType<typeof temporaryFolder>>;
  let web: Awaited<ReturnType<typeof listen>>;
  let served: string;
  beforeEach(async () => {
    folder = await temporaryFolder();
    served = PROGRAM;
    web = await listen((_request, response) => void response.end(served));
    // Um systemctl que so anota, e o Node ja baixado: o teste nao toca no systemd nem na internet.
    await mkdir(join(folder.path, "bin"));
    await writeFile(join(folder.path, "bin/systemctl"), `#!/bin/sh\necho "systemctl $*" >>"$HOME/chamadas"\n`);
    await chmod(join(folder.path, "bin/systemctl"), 0o755);
    await mkdir(home(), { recursive: true });
    await symlink(process.execPath, join(home(), `node-${NODE_VERSION}`));
    const script = await readFile(fileURLToPath(new URL("../install.sh", import.meta.url)), "utf8");
    await writeFile(join(folder.path, "install.sh"), script.replace("@PROGRAM_SHA256@", sha256(PROGRAM)));
  });
  afterEach(async () => {
    await web.close();
    await folder.remove();
  });

  const home = () => join(folder.path, ".local/share/candeia-modelos");
  const unit = () => join(folder.path, ".config/systemd/user/candeia-modelos.service");
  const calls = async () => (existsSync(join(folder.path, "chamadas")) ? (await readFile(join(folder.path, "chamadas"), "utf8")).trim().split("\n") : []);
  const install = (...args: string[]) => {
    const { promise, resolve } = Promise.withResolvers<{ code: number; output: string }>();
    execFile("sh", [join(folder.path, "install.sh"), ...args], { env: { HOME: folder.path, PATH: `${join(folder.path, "bin")}:${process.env.PATH}` } }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }));
    return promise;
  };

  it("entra na conta e só depois liga o serviço do usuário", async () => {
    expect(await install(web.url, "https://auth.example", "codigo")).toMatchObject({ code: 0, output: expect.stringContaining("Pronto") });
    expect(await calls()).toEqual([
      "systemctl --user show-environment",
      "pair https://auth.example codigo",
      "systemctl --user daemon-reload",
      "systemctl --user enable candeia-modelos.service",
      "systemctl --user restart candeia-modelos.service",
    ]);
    const text = await readFile(unit(), "utf8");
    expect(text).toContain(`ExecStart="${home()}/node-${NODE_VERSION}" "${home()}/candeia-modelos.cjs" run`);
    expect(text).toContain("RestartPreventExitStatus=77");
  });

  it("um programa diferente do esperado não roda", async () => {
    served = `${PROGRAM}// adulterado`;
    expect(await install(web.url, "https://auth.example", "codigo")).toMatchObject({ code: 1, output: expect.stringContaining("diferente do esperado") });
    expect(await calls()).toEqual(["systemctl --user show-environment"]);
    expect(existsSync(join(home(), "candeia-modelos.cjs"))).toBe(false);
  });

  it("um código que não vale mais não deixa serviço nenhum", async () => {
    expect((await install(web.url, "https://auth.example", "codigo-vencido")).code).toBe(1);
    expect(existsSync(unit())).toBe(false);
  });

  it("o comando pela metade não faz nada", async () => {
    expect((await install(web.url)).code).toBe(1);
    expect(await calls()).toEqual([]);
  });

  it("--remove desliga o serviço e apaga tudo o que é do programa, e só isso", async () => {
    await install(web.url, "https://auth.example", "codigo");
    await writeFile(join(folder.path, ".local/share/de-outro"), "fica");
    expect((await install("--remove")).code).toBe(0);
    expect(existsSync(home())).toBe(false);
    expect(existsSync(unit())).toBe(false);
    expect(existsSync(join(folder.path, ".local/share/de-outro"))).toBe(true);
    expect(await calls()).toContain("systemctl --user disable --now candeia-modelos.service");
  });
});

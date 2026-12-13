import { spawn } from "node:child_process";

/**
 * O supervisor de processos do container (#350): roda os passos de preparo, um de cada vez (as migrations de `app.db` e de
 * `agents.db`), e so entao sobe os servicos (a API e o worker) lado a lado.
 *
 * - Fail-fast: se um servico sai sem ter sido pedido, ate com codigo 0, o supervisor para o outro e sai com erro. O pod
 *   reinicia inteiro, em vez de ficar de pe com a metade morta (a sonda TCP da API nao ve um worker caido).
 * - Desligamento limpo: SIGTERM ou SIGINT vao para os dois servicos. Um segundo sinal e ignorado. Quem nao sair em
 *   `killAfterMs` leva SIGKILL (o prazo fica abaixo dos 30 s que o Kubernetes da).
 *
 * Cada comando e `{ name, command, args }`. O supervisor nao conhece apps, bancos nem caminhos: quem monta os comandos
 * e o entrypoint.
 *
 * @typedef {{ name: string, command: string, args?: string[] }} Spec
 * @param {{ steps: Spec[], services: Spec[], env?: NodeJS.ProcessEnv, cwd?: string, killAfterMs?: number, log?: (message: string) => void }} options
 * @returns {Promise<number>} o codigo de saida do processo
 */
export function runSupervisor({ steps, services, env = process.env, cwd = process.cwd(), killAfterMs = 25_000, log = defaultLog }) {
  return new Promise((resolve) => {
    /** @type {Map<string, import("node:child_process").ChildProcess>} */
    const alive = new Map();
    let stopping = false;
    let failure = 0;
    let killTimer;
    let signalReceived;

    const spawnSpec = (spec) => spawn(spec.command, spec.args ?? [], { env, cwd, stdio: "inherit" });

    const finish = (code) => {
      clearTimeout(killTimer);
      process.off("SIGTERM", onSignal);
      process.off("SIGINT", onSignal);
      resolve(code);
    };

    const stopAll = (signal) => {
      for (const [name, child] of alive) {
        log(`enviando ${signal} a ${name}`);
        child.kill(signal);
      }
      killTimer ??= setTimeout(() => {
        for (const [name, child] of alive) {
          log(`${name} nao saiu em ${killAfterMs} ms; SIGKILL`);
          child.kill("SIGKILL");
        }
        failure ||= 1;
      }, killAfterMs);
      killTimer.unref();
    };

    function onSignal(signal) {
      if (stopping) {
        log(`${signal} ignorado: ja estou desligando`);
        return;
      }
      stopping = true;
      signalReceived = signal;
      log(`${signal} recebido; desligando os servicos`);
      stopAll(signal);
      if (alive.size === 0) finish(0);
    }
    process.on("SIGTERM", onSignal);
    process.on("SIGINT", onSignal);

    const runStep = (spec) =>
      new Promise((done) => {
        log(`passo ${spec.name}`);
        const child = spawnSpec(spec);
        alive.set(spec.name, child);
        child.on("error", (error) => {
          alive.delete(spec.name);
          log(`${spec.name} nao pôde iniciar: ${error.message}`);
          done(1);
        });
        child.on("exit", (code, signal) => {
          alive.delete(spec.name);
          done(signal ? 1 : (code ?? 1));
        });
      });

    const startServices = () => {
      let remaining = services.length;
      if (remaining === 0) return finish(0);
      for (const spec of services) {
        const child = spawnSpec(spec);
        alive.set(spec.name, child);
        log(`${spec.name} iniciado (pid ${child.pid})`);
        const gone = (description, code) => {
          alive.delete(spec.name);
          remaining -= 1;
          if (!stopping) {
            // Inesperado, ate com codigo 0: o servico era para ficar de pe.
            stopping = true;
            failure = code && code !== 0 ? code : 1;
            log(`${spec.name} saiu sem ser pedido (${description}); parando o resto`);
            stopAll("SIGTERM");
          } else if (code !== 0 && !(signalReceived && description === `sinal ${signalReceived}`)) {
            // Durante o desligamento pedido, sair pelo sinal recebido ou com codigo 0 e limpo.
            failure ||= code || 1;
            log(`${spec.name} saiu com erro durante o desligamento (${description})`);
          }
          if (remaining === 0) finish(failure);
        };
        child.on("error", (error) => {
          log(`${spec.name} nao pôde iniciar: ${error.message}`);
          gone(`erro: ${error.message}`, 1);
        });
        child.on("exit", (code, signal) => gone(signal ? `sinal ${signal}` : `codigo ${code}`, signal ? 1 : (code ?? 1)));
      }
    };

    (async () => {
      for (const step of steps) {
        const code = await runStep(step);
        if (stopping) return finish(signalReceived ? 1 : failure || 1);
        if (code !== 0) {
          log(`passo ${step.name} falhou (codigo ${code}); nada sobe`);
          return finish(code || 1);
        }
      }
      if (stopping) return finish(1);
      startServices();
    })();
  });
}

function defaultLog(message) {
  console.log(`[supervisor] ${message}`);
}

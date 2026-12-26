/**
 * O JavaScript volta atras quando uma expressao falha, e um texto montado para isso trava o processo. Cada padrao tem aqui
 * as suas entradas hostis, no tamanho maximo aceito: o comeco do padrao repetido sem nunca fechar, sequencias longas da
 * classe de caracteres do corpo e quase-acertos alternados. Padrao novo sem entrada aqui quebra o primeiro teste.
 */
import { describe, expect, it } from "vitest";
import { DETECTORS } from "./detectors";
import { maskSensitiveData, SANITIZER_MAX_CHARS, sanitize, stripHiddenText } from "./index";
import { viewOf, viewsOf } from "./view";

/**
 * Folgado: a maquina e dividida e a suite roda em paralelo. O pior padrao custa perto de 110 ms sozinho e quatro vezes isso
 * sob carga; um padrao quadratico neste tamanho passa de um segundo.
 */
const CEILING_MS = 1_000;

const fill = (unit: string, prefix = "") => (prefix + unit.repeat(Math.ceil(SANITIZER_MAX_CHARS / unit.length))).slice(0, SANITIZER_MAX_CHARS);

const HEADER = ["-----BEGIN ", "PRIVATE KEY-----"].join("");
const FOOTER = ["-----END ", "PRIVATE KEY-----"].join("");

const openers = {
  key: [fill(HEADER), fill(`${HEADER}\n`), fill("-----BEGIN A A A "), fill("A ", "-----BEGIN "), fill("b3BlbnNzaC1rZXktdjEAAAAA\n", `${HEADER}\n`), fill(" \n", HEADER), fill("\\n", HEADER), fill("Version: 1\n", `${HEADER}\n`), fill(FOOTER)],
};

const prefixed = (prefix: string, body = "a") => [fill(prefix), fill(body, prefix), fill(`${prefix}${body.repeat(8)} `), fill(`${prefix.slice(0, -1)} `)];

const assignment = [fill("a", "X"), fill("-a", "X"), fill("_KEY", "A"), fill("password:"), fill("password: "), fill("password=\""), fill("A_KEY = "), fill("\\", "password"), fill(" ", "password:"), fill(".", "password="), fill("token:'")];
const phrase = (word: string) => [fill(`${word} `), fill(`${word} é `), fill(`${word}: `), fill(`${word} é é é `), fill(" ", `${word} é`), fill("a", `${word} é `), fill("1", `${word} `), fill(`${word} é "`)];

const HOSTILE: Record<string, readonly string[]> = {
  private_key: openers.key,
  private_key_block: openers.key,
  sk: [...prefixed("sk-"), fill("%3Dsk-"), fill("-", "sk-")],
  stripe: prefixed("sk_live_"),
  github: prefixed("ghp_"),
  github_pat: prefixed("github_pat_"),
  gitlab: [...prefixed("glpat-"), fill(".a", `glpat-${"a".repeat(20)}`)],
  npm: prefixed("npm_"),
  pypi: prefixed("pypi-AgE"),
  braid_key: [...prefixed("bak_"), ...prefixed("bdk_"), fill("-", "bak_"), fill("_", "bdk_"), fill("bak_"), fill("%3Dbak_")],
  onepassword: [...prefixed("ops_"), fill("-", "ops_"), fill("ops_")],
  ai_memory: prefixed("aim_"),
  aws: prefixed("AKIA", "A"),
  google: prefixed("AIza"),
  gemini: prefixed("AQ.Ab"),
  google_oauth: prefixed("1//"),
  meta: prefixed("EAA"),
  telegram: [...prefixed("123456:AA"), fill("1"), fill("123456:")],
  ghl: prefixed("pit-", "0"),
  slack: prefixed("xoxb-"),
  slack_app: prefixed("xapp-"),
  jwt: [...prefixed("eyJ"), fill("eyJaaaaaaaaaaaaaaaa."), fill("eyJ-"), fill(".eyJ")],
  base64_json: [...prefixed("eyJ"), fill("eyJ+"), fill("eyJ/")],
  bearer: [fill("bearer "), fill(" ", "bearer"), fill("a", "bearer ")],
  url_credentials: [fill("a"), fill("a:"), fill("a://"), fill("a://b:"), fill("a", "a://b:"), fill("a+", "x"), fill("a://b:c"), fill("@", "a://b:")],
  card: [fill("1 "), fill("1"), fill("4111 "), fill("4 "), fill("4111 111 "), fill("12345678901234 ")],
  cpf: [fill("111.111.111-1"), fill("1."), fill("cpf "), fill("cpf 111 "), fill("cpf"), fill("11111111111 "), fill("1")],
  assignment,
  password_phrase: phrase("senha"),
  pin_phrase: phrase("pin"),
  code_phrase: [...phrase("otp"), fill("código de "), fill(" ", "código"), fill("código de verificação é ")],
  cvv_phrase: phrase("cvv"),
  key_phrase: [...phrase("token"), fill(" ", "api"), fill("chave de ")],
  value_first: [fill("1234 é o "), fill(" ", "1234"), fill("1234 é o meu "), fill("1")],
  bearer_any: [fill("bearer "), fill("a", "bearer ")],
  assignment_any: assignment,
  credential_path: [fill("/a"), fill("/.ssh"), fill("\\.config/"), fill("/"), fill("/.ssha")],
};
for (const id of Object.keys(HOSTILE)) if (HOSTILE[`${id}_any`] === undefined && DETECTORS.some((item) => item.id === `${id}_any`)) HOSTILE[`${id}_any`] = HOSTILE[id] as string[];

/** As camadas que esvaziam ou leem o texto antes dos padroes: terminal, escapes de JSON, invisiveis, acentos e etiquetas. */
const LAYERS: readonly string[] = [
  fill("\u001b["),
  fill("\u001b[1;"),
  fill("\u001b[;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;"),
  fill("\u001b]0;"),
  fill("\u001b]"),
  fill("\u001b"),
  fill("\u001b[0m", "sk-"),
  fill("\\u"),
  fill("\\u00"),
  fill("\\ud800"),
  fill("\\ud83d\\ude00"),
  fill("\\\\"),
  fill('\\"'),
  fill("\\u0073k-"),
  fill("\\", "a"),
  fill("\\n\u200b"),
  fill("\u202e\u2066\u2061"),
  fill("\u{e0041}"),
  fill("🏴\u{e0067}\u{e0062}"),
  fill("\ufeff"),
  fill("\u0007"),
];

const once = (run: () => unknown) => {
  const started = performance.now();
  run();
  return performance.now() - started;
};

/**
 * O melhor de tres medidas: uma pausa da maquina cheia (a suite inteira roda em paralelo) nao reprova um codigo linear, e um
 * custo quadrado continua estourando o teto nas tres.
 */
const elapsed = (run: () => unknown) => Math.min(once(run), once(run), once(run));

describe("entradas hostis no tamanho maximo", () => {
  it("todo padrao tem as suas", () => {
    expect(DETECTORS.filter((detector) => !HOSTILE[detector.id]?.length).map((detector) => detector.id)).toEqual([]);
  });

  it.each(DETECTORS.map((detector) => [detector.id, detector] as const))("%s responde dentro do teto", (id, detector) => {
    for (const [index, input] of (HOSTILE[id] ?? []).entries()) {
      expect(input.length).toBe(SANITIZER_MAX_CHARS);
      for (const view of viewsOf(input)) {
        expect(elapsed(() => detector.find(view.text)), `${id}, entrada ${index}: ${input.slice(0, 40)}`).toBeLessThan(CEILING_MS);
      }
    }
  }, 60_000);

  it("o texto inteiro, com todos os padroes juntos, tambem responde", () => {
    const inputs = [...new Set(Object.values(HOSTILE).flat()), ...LAYERS, fill("\u200b"), fill("é\u200b"), fill("é".normalize("NFD")), fill("\u0301", "a")];
    for (const [index, input] of inputs.entries()) {
      expect(elapsed(() => sanitize(input)), `sanitize, entrada ${index}: ${input.slice(0, 40)}`).toBeLessThan(CEILING_MS * 4);
      expect(elapsed(() => maskSensitiveData(input)), `mascara, entrada ${index}: ${input.slice(0, 40)}`).toBeLessThan(CEILING_MS * 4);
    }
  }, 120_000);
});

describe("as camadas de texto no tamanho maximo", () => {
  it.each(LAYERS.map((input, index) => [index, input] as const))("a entrada %i responde dentro do teto, em todas as vistas", (index, input) => {
    expect(input.length).toBe(SANITIZER_MAX_CHARS);
    expect(elapsed(() => viewsOf(input)), `vistas, entrada ${index}`).toBeLessThan(CEILING_MS);
    expect(elapsed(() => stripHiddenText(input)), `strip, entrada ${index}`).toBeLessThan(CEILING_MS);
  });

  it("os varios fechos de uma sequencia de terminal nao custam quadrado", () => {
    // Cada ESC abre uma procura que para no proximo ESC: dezenas de milhares de aberturas sem fim continuam lineares.
    const opens = "\u001b]0;a".repeat(SANITIZER_MAX_CHARS / 5);
    expect(elapsed(() => stripHiddenText(opens))).toBeLessThan(CEILING_MS);
    expect(elapsed(() => viewsOf(opens))).toBeLessThan(CEILING_MS);
  });

  it("a mascara de um registro longo continua linear depois de o processo aquecer", () => {
    // O V8 ja otimizado le uma corda de pedacos caractere por caractere em tempo quadrado: o texto tem de ser juntado de uma vez.
    for (let round = 0; round < 3; round += 1) sanitize("\u001b]0;a".repeat(1_600));
    const colored = "\u001b[32mok\u001b[0m linha de log\n".repeat(10_000);
    const secrets = "senha é Tigre#2024 e segue\n".repeat(8_000);
    for (const log of [colored, `\u0007${secrets}`]) expect(elapsed(() => maskSensitiveData(log))).toBeLessThan(CEILING_MS);
  }, 120_000);
});

describe("tamanho maximo", () => {
  it("acima dele o texto e recusado por tamanho, com ou sem dado sensivel", () => {
    expect(sanitize("a".repeat(SANITIZER_MAX_CHARS))).toEqual({ ok: true });
    expect(sanitize("a".repeat(SANITIZER_MAX_CHARS + 1))).toEqual({ ok: false, reason: "too_long" });
    expect(sanitize("\u200b".repeat(SANITIZER_MAX_CHARS + 1))).toEqual({ ok: false, reason: "too_long" });
  });

  it("um valor no fim de um texto do tamanho maximo e achado", () => {
    const secret = " minha senha é Tigre#2024";
    expect(sanitize("a ".repeat(SANITIZER_MAX_CHARS).slice(0, SANITIZER_MAX_CHARS - secret.length) + secret)).toMatchObject({ ok: false });
  });

  it("a mascara vale para qualquer tamanho", () => {
    expect(maskSensitiveData(`${"a ".repeat(SANITIZER_MAX_CHARS)}minha senha é Tigre#2024`)).toContain("[REDACTED:password]");
  });
});

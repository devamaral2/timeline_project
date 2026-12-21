import { describe, expect, it } from "vitest";
import {
  maskSensitiveData,
  parseSensitiveDataMessage,
  sanitize,
  type SensitiveKind,
  SENSITIVE_KINDS,
  sensitiveDataMessage,
  UNTYPED_SENSITIVE_KIND,
} from "./index";

// Todo valor daqui e inventado. Os prefixos sao montados por concatenacao para nao parecerem chaves de verdade a quem
// varre o repositorio.
const join = (...parts: string[]) => parts.join("");
const SK = join("sk", "-proj-", "Q7mZ2vK9pL4xT8wR3nB6yH1c");
const GHP = join("ghp", "_", "9fK2mQ7vX4tL8pR3wZ6nB1cY5hJ0dS2aG4eU");
const AKIA = join("AK", "IA", "Z7Q2M9K4P1X8T3VB");
const AIZA = join("AIza", "Sy9fK2mQ7vX4tL8pR3wZ6nB1cY5hJ0dS2aG");
const SLACK = join("xo", "xb-", "4839201756-Kq8Lm2Np5Rs7");
const STRIPE = join("sk", "_live_", "8hT3kL9mQ2wX5vB7nR4p");
const JWT = join("ey", "JhbGciOiJIUzI1NiJ9", ".", "ey", "JzdWIiOiIxMjM0NTY3ODkwIn0", ".", "c2lnbmF0dXJlX2Zha2VfMTIzNDU2");
const BODY = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
const pem = (label: string, body = BODY) => join("-----BEGIN ", label, "-----\n", body, "\n-----END ", label, "-----");

const SENSITIVE: readonly (readonly [string, SensitiveKind])[] = [
  // cartao
  ["Paga com o cartão 4111 1111 1111 1111, validade 12/29.", "card"],
  ["my card number is 5555-5555-5555-4444", "card"],
  ["usa o amex 3782 822463 10005 nessa compra", "card"],
  ["cartão:4012888888881881 cvv 123", "card"],
  ["4111 1111 1111 1111 123", "card"],
  ["o cvv do meu cartão é 482", "card"],
  ["compra no elo 6362 9700 0045 7013", "card"],
  // CPF
  ["Meu CPF é 123.456.789-09.", "cpf"],
  ["cadastra a Ana, cpf 529.982.247-25", "cpf"],
  ["CPF 52998224725", "cpf"],
  ["my cpf is 111.444.777-35", "cpf"],
  // chave de acesso
  [`API_KEY=${SK}`, "api_key"],
  [`o token é ${GHP}`, "api_key"],
  [`use ${AKIA} pra subir no S3`, "api_key"],
  [`a chave do maps é ${AIZA}`, "api_key"],
  [`webhook do slack: ${SLACK}`, "api_key"],
  [`stripe ${STRIPE}`, "api_key"],
  [`Authorization: Bearer ${JWT}`, "api_key"],
  [`curl -H "X-Api-Key: 8fA2kL9mQ7wX3vB6nR1p" https://exemplo.invalid`, "api_key"],
  ["MY_INTERNAL_API_KEY=a8f3k2m9q7w1", "api_key"],
  ["GITHUB_TOKEN=0f9a8b7c6d5e4f3a2b1c", "api_key"],
  ["o token é 8b1a9953c4611296a827abf8c47804d7", "api_key"],
  ["minha api key é Zx81Kq44Lm09Pt27", "api_key"],
  ["my client secret is v3ryS3cretValue2024", "api_key"],
  [`{"access_token": "ya29.a0AfH6SMBx7kQ2mP9"}`, "api_key"],
  // chave privada
  [`guarda isto\n${pem(join("OPENSSH PRIVATE", " KEY"))}`, "private_key"],
  [pem(join("RSA PRIVATE", " KEY")), "private_key"],
  [join("-----BEGIN PRIVATE", " KEY----- ", BODY, " -----END PRIVATE", " KEY-----"), "private_key"],
  [join("-----BEGIN EC PRIVATE", " KEY-----\n", BODY), "private_key"],
  // endereco com senha
  ["postgres://admin:SuperSecreta99@db.exemplo.invalid:5432/prod", "url_credentials"],
  ["clona de https://rafa:h9Kp2mQx@git.exemplo.invalid/repo.git", "url_credentials"],
  ["redis://:Zk3mP9qL@cache.exemplo.invalid:6379", "url_credentials"],
  ["mongodb+srv://app:p%40ss1234@cluster.exemplo.invalid/base", "url_credentials"],
  // senha
  ["minha senha é Tigre#2024", "password"],
  ["a senha do wifi é casa1234", "password"],
  ["Anota: a senha do banco: 847261", "password"],
  ["meu login é rafa e a senha é Tigre#2024, confere o extrato", "password"],
  ["senha do e-mail do trabalho = Abc12345!", "password"],
  ['a senha é "cavalo correto bateria"', "password"],
  ["minha senha é girassol", "password"],
  ["a senha nova é essa: Verao2025", "password"],
  ["a senha é:\nTigre2024", "password"],
  ["senha Tigre#2024", "password"],
  ["my password is hunter2", "password"],
  ["the wifi password: correct-horse-battery-staple", "password"],
  ["Password = P@ssw0rd!", "password"],
  ["DB_PASSWORD=hunter2", "password"],
  [`{"password":"p@ssw0rd!","host":"db"}`, "password"],
  ["meu passcode é 938271", "password"],
  // PIN
  ["o PIN do cartão é 4821", "pin"],
  ["PIN 739104", "pin"],
  ["my pin is 2580", "pin"],
  ["pin do chip: 1379", "pin"],
  ["4821 é o meu PIN", "pin"],
  // codigo de verificacao
  ["o código de verificação é 482913", "verification_code"],
  ["chegou o codigo de verificacao 118274 no celular", "verification_code"],
  ["código de segurança do app: 55219", "verification_code"],
  ["my verification code is 904-118", "verification_code"],
  ["the OTP is 493022", "verification_code"],
  ["2FA code: 663201", "verification_code"],
  ["o código do whatsapp que chegou é 381-552", "verification_code"],
  ["739182 é o código de verificação", "verification_code"],
  // decomposicao Unicode (NFD) nao esconde a frase
  ["o código de verificação é 482913".normalize("NFD"), "verification_code"],
];

const HARMLESS: readonly string[] = [
  // falar sobre senhas
  "Gera uma senha forte de 16 caracteres pra mim.",
  "Esqueci minha senha do banco, o que faço?",
  "A senha é importante, né?",
  "a senha é forte?",
  "minha senha é a mesma de sempre",
  "a senha é a mesma.",
  "a senha do servidor é gerada automaticamente.",
  "my password is not working",
  "My password is wrong.",
  "A senha é obrigatória.",
  "Regras de senha: letras, números e símbolos",
  "o campo password: string; e o token: number;",
  "o app pede senha de 8 a 16 caracteres",
  "troquei a senha em 2024 e desde então não entra",
  "lembre de trocar a senha até sexta",
  "como funciona o hash de password com bcrypt?",
  "password hashing is SHA-256 here",
  "Qual o PIN padrão do roteador?",
  "pin essa mensagem no topo",
  "o código de verificação não chegou",
  "o código de verificação tem 6 dígitos",
  "qual é o código do produto 123456?",
  "o token expirou, gera outro",
  "chave de acesso da nota: 3519 0608 2900 2000 0181 5500 1000 0000 0110 1234 5678",
  "a senha expira: amanhã",
  "senha do wifi: trocar",
  "reset my password: please",
  "a senha mudou em: 21/12/2026",
  "cria uma tarefa para trocar a senha do banco amanhã às 9h",
  "a senha do email é aquela de sempre",
  "password: z.string().min(8),",
  "secretKey: config.secretKey,",
  "apiKey: env.OPENAI_API_KEY",
  "password: user.password!",
  "const API_KEY = process.env.API_KEY;",
  "password = getpass.getpass()",
  'token = response.json()["access_token"]',
  "password: credentials[0]",
  'token := os.Getenv("SERVICE_TOKEN")',
  '<input type="password" name="password" value="">',
  "if (password.length < 8) throw new Error('senha curta')",
  '{"password": "Digite sua senha"}',
  // caminhos e nomes de variavel
  "Olha o arquivo ~/.ssh/config pra mim",
  "onde fica /home/ana/.aws/credentials?",
  "A variável DB_PASSWORD está vazia no deploy",
  "configure a API_KEY e o ADMIN_PASSWORD no ambiente",
  "export API_KEY=$OPENAI_API_KEY",
  "export DB_PASSWORD=${DB_PASSWORD}",
  "password: process.env.DB_PASSWORD",
  "const password = req.body.password;",
  "const user = { password: hashedPassword }",
  "PASSWORD_FILE=/run/secrets/db_password",
  "SORT_KEY=created_at",
  "max_tokens: 4096",
  // exemplos genericos
  "O formato postgres://usuario:senha@host:5432/banco é o certo?",
  "postgres://user:${DB_PASS}@host/db",
  "https://usuario:<sua_senha>@git.exemplo.invalid",
  "Como configurar? Tipo export API_KEY=<sua_chave>.",
  "API_KEY=sua-chave-aqui",
  "DB_PASSWORD=xxxx",
  "a senha é xxxx",
  "minha senha é ********",
  "password: <your-password>",
  "password=changeme",
  join("o formato é sk", "-xxxxxxxxxxxxxxxxxxxxxxxx"),
  join("coloca sk", "-sua-chave-aqui-do-openai no .env"),
  join("o exemplo da AWS é AK", "IAIOSFODNN7EXAMPLE"),
  join("ghp", "_XXXXXXXXXXXXXXXXXXXXXXXXXXXX"),
  "Authorization: Bearer <seu_token>",
  join("-----BEGIN PRIVATE", " KEY----- ... -----END PRIVATE", " KEY-----"),
  join("a chave começa com -----BEGIN OPENSSH PRIVATE", " KEY----- e termina com END"),
  // numeros que nao sao cartao nem CPF
  "Pedido 1234 5678 9012 3456 chegou?",
  "me liga no +55 11 91234-5678",
  "o CNPJ é 12.345.678/0001-95",
  "CEP 01310-100, número 1578",
  "boleto 23793.38128 60000.000003 00000.000408 1 84430000012345",
  "CPF 111.111.111-11 é válido?",
  "o telefone é 11987654321",
  "código de barras 7891234567895",
  "o timestamp 1766300000000 está certo?",
  "Reunião às 15h com 12 pessoas no dia 21/12/2026.",
  "o hash do commit é a53ff4953e1c2b7a9d0f8e6c4b2a19087f6e5d4c",
];

describe("sanitize: recusa o valor de verdade e diz o tipo", () => {
  it("tem ao menos 60 casos sensiveis e cobre todos os tipos", () => {
    expect(SENSITIVE.length).toBeGreaterThanOrEqual(60);
    expect(new Set(SENSITIVE.map(([, kind]) => kind))).toEqual(new Set(SENSITIVE_KINDS));
  });

  it.each(SENSITIVE)("recusa %j", (text, kind) => {
    expect(sanitize(text)).toEqual({ ok: false, reason: "sensitive_data", kind });
  });
});

describe("sanitize: nao recusa o que so fala do assunto", () => {
  it.each(HARMLESS)("deixa passar %j", (text) => {
    expect(sanitize(text)).toEqual({ ok: true });
  });
});

describe("a mensagem da execucao recusada", () => {
  it.each([...SENSITIVE_KINDS, UNTYPED_SENSITIVE_KIND] as const)("se le de volta: %s", (kind) => {
    expect(parseSensitiveDataMessage(sensitiveDataMessage(kind))).toBe(kind);
  });

  it("a recusa sem tipo (a da roteadora) nao e um dos tipos que o sanitizador acha", () => {
    expect(SENSITIVE_KINDS).not.toContain(UNTYPED_SENSITIVE_KIND);
    expect(sensitiveDataMessage(UNTYPED_SENSITIVE_KIND)).toBe("sensitive_data: the request carries a sensitive value (other)");
  });

  it("outro erro nao e recusa", () => {
    expect(parseSensitiveDataMessage("sensitive_data: something else")).toBeUndefined();
  });
});

describe("maskSensitiveData", () => {
  it("troca so o valor pela marca do tipo", () => {
    expect(maskSensitiveData("minha senha é Tigre#2024, ok?")).toBe("minha senha é [REDACTED:password], ok?");
    expect(maskSensitiveData("postgres://admin:SuperSecreta99@db.exemplo.invalid/prod")).toContain("[REDACTED:url_credentials]");
  });

  it("os padroes largos mascaram e nunca recusam", () => {
    for (const text of ["cat ~/.ssh/id_rsa", "SOMETHING_SECRET=foo", "Authorization: Bearer abcdefghijklmnopqrst"]) {
      expect(maskSensitiveData(text), text).toContain("[REDACTED:");
      expect(sanitize(text), text).toEqual({ ok: true });
    }
  });

  it.each(SENSITIVE)("nada recusado sobrevive a mascara: %j", (text) => {
    expect(sanitize(maskSensitiveData(text))).toEqual({ ok: true });
  });

  it("deixa como veio o texto sem nada a mascarar", () => {
    // A mascara e mais larga de proposito: caminhos de credencial, tokens de exemplo, bloco fechado sem corpo e variaveis em _KEY.
    const wider = /[~/]\.(?:ssh|aws)|sk-|ghp_|AKIA|SORT_KEY|changeme|BEGIN PRIVATE KEY----- \.\.\./;
    for (const text of HARMLESS.filter((item) => !wider.test(item))) expect(maskSensitiveData(text), text).toBe(text);
  });
});

describe("o valor nunca volta", () => {
  it.each(SENSITIVE)("a resposta nao traz o valor de %j", (text) => {
    const result = JSON.stringify(sanitize(text));
    for (const word of text.split(/[\s"']+/).filter((item) => item.length >= 6 && /\d/.test(item))) expect(result).not.toContain(word);
  });
});

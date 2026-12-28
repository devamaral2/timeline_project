import { randomBytes } from "node:crypto";
import {
  CUSTOM_PROVIDER_ID_PREFIX,
  CUSTOM_PROVIDER_LIMIT_CODE,
  CUSTOM_PROVIDER_URL_CODE,
  customProviderBaseUrl,
  type CustomProviderDto,
  type CustomProviderModel,
  MAX_CUSTOM_PROVIDER_MODELS,
  MAX_CUSTOM_PROVIDERS,
} from "@repo/contracts/providers";
import { createCustomProviderInputSchema, updateCustomProviderInputSchema } from "@repo/contracts/schemas";
import type { CustomProviderStore } from "@repo/domain";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";

const MAX_SLUG = 40;

/** O nome da pessoa so deixa o id legivel; quem o faz unico, e nunca repetido, e a parte sorteada. */
function newProviderId(name: string): string {
  const slug = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replaceAll(" ", "-").slice(0, MAX_SLUG).replace(/-$/, "");
  return `${CUSTOM_PROVIDER_ID_PREFIX}${slug ? `${slug}-` : ""}${randomBytes(6).toString("hex")}`;
}

/** Mensagem fixa: a do validador cita nomes de campo que vieram no corpo. */
const invalidInput = () =>
  new BadRequestError(`Envie um nome, o formato da API e de 1 a ${MAX_CUSTOM_PROVIDER_MODELS} modelos, cada um com um id diferente.`);
const notFound = () => new NotFoundError("Esta API personalizada não existe.");

/** Uma chave colada num destes campos ficaria gravada as claras e apareceria nas telas. */
const refuseSecrets = ({ name, models }: { name: string; models: readonly CustomProviderModel[] }, ...others: string[]): void =>
  refuseSensitiveData(name, ...others, ...models.flatMap((model) => [model.id, model.name]));

/**
 * As APIs personalizadas da pessoa (ADR 0098): o cadastro, sem a chave, que se salva no vault com o id daqui como nome. A API
 * nunca chama o endereco: quem o chama, e confere a cada conexao que ele e publico, e o worker.
 */
export class CustomProvidersUseCase {
  constructor(private readonly store: CustomProviderStore) {}

  async create(userId: string, body: unknown): Promise<CustomProviderDto> {
    const input = createCustomProviderInputSchema.safeParse(body);
    if (!input.success) throw invalidInput();
    const { baseUrl: rawUrl, ...config } = input.data;
    refuseSecrets(config, rawUrl);
    const baseUrl = customProviderBaseUrl(rawUrl);
    if (!baseUrl) {
      throw new HttpError(400, "O endereço precisa começar com https:// e ser de um site público, sem porta, senha nem parâmetros.", { code: CUSTOM_PROVIDER_URL_CODE });
    }
    const provider: CustomProviderDto = { id: newProviderId(config.name), baseUrl, ...config };
    if (!(await this.store.create(userId, provider, MAX_CUSTOM_PROVIDERS))) {
      throw new HttpError(409, `Você já tem ${MAX_CUSTOM_PROVIDERS} APIs personalizadas. Remova uma para adicionar outra.`, { code: CUSTOM_PROVIDER_LIMIT_CODE });
    }
    return provider;
  }

  async update(userId: string, id: string, body: unknown): Promise<CustomProviderDto> {
    const input = updateCustomProviderInputSchema.safeParse(body);
    if (!input.success) throw invalidInput();
    refuseSecrets(input.data);
    if (!(await this.store.update(userId, id, input.data))) throw notFound();
    const saved = await this.store.get(userId, id);
    if (!saved) throw notFound();
    return saved;
  }

  /** A chave dela sai do vault junto. Quem a usava como padrao, ou num agente, passa a ver que o modelo saiu. */
  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.store.remove(userId, id))) throw notFound();
  }
}

/**
 * O `companies` das opções de modelo nas fixtures: aqui cada provedor é um grupo, e cada modelo dele tem os níveis de
 * `efforts`. O agrupamento de verdade é da API; o que o app lê daqui é o que se pode escolher em cada modelo.
 */
import { modelOptionsSchema } from "../../../packages/contracts/src/schemas";

interface Raw {
  providers: readonly { id: string; name: string; models: readonly { id: string; name: string }[] }[];
  efforts: readonly string[];
}

export const companiesOf = ({ providers, efforts }: Raw) =>
  providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    models: provider.models.map((model) => ({
      id: `${provider.id}/${model.id}`,
      name: model.name,
      connections: [{ provider: provider.id, name: provider.name, model: model.id, efforts: [...efforts], fast: false, ultracode: false }],
    })),
  }));

export const optionsOf = <Options extends Raw>(options: Options) => modelOptionsSchema.parse({ ...options, companies: companiesOf(options) });

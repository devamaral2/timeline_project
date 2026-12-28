/**
 * Gera as fixtures JSON que os testes Kotlin do app Android leem, a partir dos
 * schemas Zod e das funções TypeScript. O app Kotlin não importa os pacotes TS;
 * o que era import vira JSON gerado aqui e conferido pelos testes do app.
 *
 * `pnpm --filter @repo/mobile run test` roda este script antes do Gradle, e por
 * isso mexer em contrato, tema ou timeline acende o teste do mobile.
 *
 * Cada módulo em `fixtures/` devolve `{ nome: json }`; o nome vira
 * `apps/mobile/app/src/test/resources/fixtures/<nome>.json`.
 */

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { accessKeyFixtures } from "./fixtures/access-keys";
import { agendaFixtures } from "./fixtures/agenda";
import { agentFileFixtures } from "./fixtures/agent-files";
import { agentRequestFixtures } from "./fixtures/agent-request";
import { agentRunFixtures } from "./fixtures/agent-runs";
import { artifactViewFixtures } from "./fixtures/artifact-view";
import { cacheFormatFixtures } from "./fixtures/cache-format";
import { chatFixtures } from "./fixtures/chat";
import { chatRepliesFixtures } from "./fixtures/chat-replies";
import { computerFixtures } from "./fixtures/computer";
import { connectionsFixtures } from "./fixtures/connections";
import { customProvidersFixtures } from "./fixtures/custom-providers";
import { deployFixtures } from "./fixtures/deploy";
import { deployLogFixtures } from "./fixtures/deploy-log";
import { documentEditFixtures } from "./fixtures/document-edit";
import { documentsFixtures } from "./fixtures/documents";
import { entityEditFixtures } from "./fixtures/entity-edit";
import { executionFixtures } from "./fixtures/execution";
import { executorFixtures } from "./fixtures/executor";
import { externalRepositoriesFixtures } from "./fixtures/external-repositories";
import { machineFoldersFixtures } from "./fixtures/machine-folders";
import { externalWritesFixtures } from "./fixtures/external-writes";
import { facetsFixtures } from "./fixtures/facets";
import { freeUsageFixtures } from "./fixtures/free-usage";
import { generativeUiFixtures } from "./fixtures/generative-ui";
import { machineTurnFixtures } from "./fixtures/machine-turns";
import { machinesFixtures } from "./fixtures/machines";
import { modelErrorFixtures } from "./fixtures/model-errors";
import { modelPickerFixtures } from "./fixtures/model-picker";
import { notificationsFixtures } from "./fixtures/notifications";
import { personAgentFixtures } from "./fixtures/person-agents";
import { projectDetailFixtures } from "./fixtures/project-detail";
import { projectMarkFixtures } from "./fixtures/project-mark";
import { projectsFixtures } from "./fixtures/projects";
import { promptInjectionFixtures } from "./fixtures/prompt-injection";
import { providersFixtures } from "./fixtures/providers";
import { recurrenceFixtures } from "./fixtures/recurrence";
import { scheduledTaskFixtures } from "./fixtures/scheduled-task";
import { sensitiveDataFixtures } from "./fixtures/sensitive-data";
import { sessionFixtures } from "./fixtures/session";
import { speechFixtures } from "./fixtures/speech";
import { summaryCardsFixtures } from "./fixtures/summary-cards";
import { taskArtifactsFixtures } from "./fixtures/task-artifacts";
import { taskDetailFixtures } from "./fixtures/task-detail";
import { taskEditFixtures } from "./fixtures/task-edit";
import { taskHierarchyFixtures } from "./fixtures/task-hierarchy";
import { taskListFixtures } from "./fixtures/task-list";
import { taskSwipeFixtures } from "./fixtures/task-swipe";
import { taskTabsFixtures } from "./fixtures/task-tabs";
import { tasksFixtures } from "./fixtures/tasks";
import { themeFixtures } from "./fixtures/theme";
import { threadScheduleFixtures } from "./fixtures/thread-schedule";
import { timelineFixtures } from "./fixtures/timeline";
import { transcriptionFixtures } from "./fixtures/transcription";
import { vaultFixtures } from "./fixtures/vault";
import { workoutSessionFixtures } from "./fixtures/workout-session";
import { youtubeFixtures } from "./fixtures/youtube";

/** O zod que o `packages/contracts` resolve: o raiz do repositório não o tem. */
const requireFromContracts = createRequire(new URL("../../packages/contracts/package.json", import.meta.url));
// biome-ignore lint/suspicious/noExplicitAny: o tipo do zod vive no pacote de contratos.
export type FixtureContext = { z: any };

export const fixtureDirectory = fileURLToPath(new URL("../../apps/mobile/app/src/test/resources/fixtures/", import.meta.url));

export async function collectFixtures(): Promise<Record<string, unknown>> {
  const context: FixtureContext = { z: requireFromContracts("zod").z };
  return { ...sessionFixtures(context), ...timelineFixtures(), ...tasksFixtures(), ...taskListFixtures(), ...taskTabsFixtures(), ...taskSwipeFixtures(), ...executorFixtures(), ...facetsFixtures(), ...executionFixtures(), ...taskDetailFixtures(), ...taskEditFixtures(), ...taskHierarchyFixtures(), ...taskArtifactsFixtures(), ...recurrenceFixtures(), ...agendaFixtures(), ...agentRunFixtures(), ...documentsFixtures(), ...documentEditFixtures(), ...entityEditFixtures(), ...agentRequestFixtures(), ...agentFileFixtures(context), ...notificationsFixtures(), ...projectsFixtures(), ...projectDetailFixtures(), ...(await projectMarkFixtures()), ...chatFixtures(), ...chatRepliesFixtures(), ...connectionsFixtures(), ...modelPickerFixtures(), ...personAgentFixtures(), ...speechFixtures(), ...themeFixtures(), ...youtubeFixtures(), ...summaryCardsFixtures(), ...artifactViewFixtures(), ...deployFixtures(), ...deployLogFixtures(), ...transcriptionFixtures(), ...scheduledTaskFixtures(), ...threadScheduleFixtures(), ...workoutSessionFixtures(), ...cacheFormatFixtures(), ...sensitiveDataFixtures(), ...promptInjectionFixtures(), ...modelErrorFixtures(), ...freeUsageFixtures(), ...vaultFixtures(), ...providersFixtures(), ...machinesFixtures(), ...machineTurnFixtures(), ...computerFixtures(), ...accessKeyFixtures(), ...generativeUiFixtures(), ...externalWritesFixtures(), ...externalRepositoriesFixtures(), ...machineFoldersFixtures(), ...customProvidersFixtures() };
}

export async function generateFixtures(): Promise<string[]> {
  const fixtures = await collectFixtures();
  mkdirSync(fixtureDirectory, { recursive: true });
  // Fixture que o script não gera mais some junto, em vez de apodrecer.
  for (const file of readdirSync(fixtureDirectory)) {
    if (file.endsWith(".json")) rmSync(`${fixtureDirectory}${file}`);
  }
  for (const [name, value] of Object.entries(fixtures)) {
    writeFileSync(`${fixtureDirectory}${name}.json`, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  }
  return Object.keys(fixtures);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  generateFixtures().then(
    (names) => console.log(`Generated ${names.length} fixtures in ${fixtureDirectory}`),
    (error) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}

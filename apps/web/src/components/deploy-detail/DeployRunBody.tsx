"use client";

import { DetailMessage } from "@/components/detail/detail-parts";
import { getAgentRunDeploy, getAgentRunDeployStepLog } from "@/lib/api/agent-runs";
import { DeployFailureSection } from "./DeployFailureSection";
import { DeployInfoSection } from "./DeployInfoSection";
import { DeployProgressSection } from "./DeployProgressSection";
import { DeploySessionsSection } from "./DeploySessionsSection";
import { useDeployRun } from "./use-deploy-run";

/**
 * O corpo da execução do tipo `deploy` (ADR 0031): o andamento, as informações, as sessões com o log de cada etapa e a
 * falha. Os dados vêm do instantâneo que o pipeline relatou, lido por `GET /api/agent-runs/:runId/deploy`, e a tela o
 * relê enquanto ele roda; `onChanged` relê a execução a cada batida (o status e o fim vêm dela).
 */
export function DeployRunBody({ runId, onChanged }: { runId: string; onChanged: () => Promise<void> }) {
  const { run, load } = useDeployRun(runId, onChanged, getAgentRunDeploy);
  if (!run) {
    return load === "missing" ? <DetailMessage alert>Execução de deploy não encontrada.</DetailMessage>
      : load === "error" ? <DetailMessage alert>Não foi possível carregar o deploy desta execução. Tente novamente.</DetailMessage>
      : <DetailMessage>Carregando deploy…</DetailMessage>;
  }
  return (
    <>
      <DeployProgressSection run={run} />
      <DeployInfoSection run={run} />
      <DeploySessionsSection key={runId} runId={runId} run={run} readLog={(stepId, offset) => getAgentRunDeployStepLog(runId, stepId, offset)} />
      <DeployFailureSection run={run} />
    </>
  );
}

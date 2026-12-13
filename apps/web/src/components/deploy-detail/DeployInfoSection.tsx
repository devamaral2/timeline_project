"use client";

import type { DeployRunSnapshot } from "@repo/contracts";
import { DetailFact, DetailFacts, DetailSection } from "@/components/detail/detail-parts";
import { deployRunFacts } from "@/lib/deploy/deploy-run-model";
import styles from "./deploy-detail.module.css";

/** A seção "Informações" do deploy: o commit, o disparo, o destino e se os testes do mobile rodaram. */
export function DeployInfoSection({ run }: { run: DeployRunSnapshot }) {
  const facts = deployRunFacts(run);

  return (
    <DetailSection title="Informações" labelId="deploy-info">
      <DetailFacts label="Informações">
        <DetailFact label="Commit"><span className={styles.mono}>{facts.commit}</span></DetailFact>
        {facts.message ? <DetailFact label="Mensagem">{facts.message}</DetailFact> : null}
        <DetailFact label="Disparo">{facts.trigger}</DetailFact>
        <DetailFact label="Destino"><span className={styles.mono}>{facts.destination}</span></DetailFact>
        <DetailFact label="Testes do mobile">{facts.mobileTests}</DetailFact>
      </DetailFacts>
    </DetailSection>
  );
}

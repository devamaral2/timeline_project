-- De onde veio o tipo da pessoa (spec #534, #539, ADR 0082): a mesma classe dos registros (`0031`). O tipo criado por uma
-- execucao de agente nasce `model` ou `tool`; o que ja existe recebe `model` quando tem execucao de criacao.
ALTER TABLE artifact_types ADD COLUMN origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'model', 'tool'));
UPDATE artifact_types SET origin = 'model' WHERE created_by_run_id IS NOT NULL;

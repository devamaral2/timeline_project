-- Interrupcao de infraestrutura (o worker desligou, o lease venceu) nao gasta tentativa: tem contador e teto proprios.
-- `attempts` continua contando so o que o job tentou de verdade; `interruptions` conta as vezes em que ele voltou a fila
-- sem culpa dele, e acima de `max_interruptions` o job falha para nao travar a fila.
ALTER TABLE agent_jobs ADD COLUMN interruptions INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_jobs ADD COLUMN max_interruptions INTEGER NOT NULL DEFAULT 10;

-- O relato da conversa local passa a dizer que programa da maquina respondeu (#525, spec #501), e a identidade passa a ser
-- pessoa, programa e sessao: a chave externa da conversa e a de cada turno levam o programa na frente, e o programa fica no
-- `meta`. Ate aqui so o Claude da maquina relatava: toda linha gravada e dele.
UPDATE agent_conversations
  SET meta = json_set(meta, '$.program', 'claude', '$.localSessionId', COALESCE(external_key, json_extract(meta, '$.localSessionId'))),
      external_key = 'claude:' || external_key
  WHERE kind = 'local';

UPDATE agent_runs
  SET meta = json_set(meta, '$.program', 'claude'), external_key = 'claude:' || external_key
  WHERE kind = 'local-chat-turn';

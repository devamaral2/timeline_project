-- As chaves de assinatura passam a ser gravadas amarradas ao `kid` (`v2.iv.tag.ciphertext`). Quem as recifra e a subida do auth,
-- que tem a `AUTH_KEY_ENCRYPTION_KEY` (`bootstrap/signing-key-binding.ts`). Este arquivo so muda a versao, para a imagem anterior,
-- que nao abre o formato novo, recusar o banco (`migrated by a newer build`) em vez de subir e falhar em todo login: a volta de
-- release restaura o backup que o deploy fez antes (docs/runbook/deploy-k3s.md).
UPDATE auth_schema_meta SET version = 17 WHERE singleton = true;

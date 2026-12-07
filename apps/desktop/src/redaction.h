#pragma once

#include <QString>

// The secrets recognised in free text before it leaves this computer, or is kept to leave it (ADR
// 0032, item 10): the same rules, in the same order, as the API's `redactSecrets`
// (apps/api/src/api-core/local-chat/local-chat-redaction.ts). Both are checked against
// packages/contracts/src/tasks/local-chat-redaction.vectors.json. Always redact before cutting a
// text: half a secret is not recognised.
QString redactSecrets(const QString &text);

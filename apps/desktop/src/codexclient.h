#pragma once

#include "agentsession.h"

// The Codex of this computer behind the common client (spec #501, ticket #529, ADR 0092): `codex app-server` over CodexSession,
// with the environment, the policy that makes it ask, the version the app was proven on and the checks of codexpolicy.h. The
// program is `$CANDEIA_CODEX` when set (tests point it at a fake executable), else `codex` from PATH.
class CodexClient : public AgentClient {
    Q_OBJECT

public:
    explicit CodexClient(QObject *parent = nullptr) : AgentClient(parent) {}

    QString program() const override { return QStringLiteral("codex"); }
    AgentSession *openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) override;
    // `codex --version` (missing, older than the proven version, or not proven) and `codex login status` (no account). Neither opens
    // a login file of the program: it says by its exit code whether there is an account.
    void checkSetup(std::function<void(const AgentSetup &)> done) override;
};

#pragma once

#include "agentsession.h"

// The OpenCode of this computer behind the common client (spec #501, ticket #528, ADR 0089): `opencode acp` over AcpSession, with
// the environment, the configuration that makes it ask, the versions the app was proven on and the checks of opencodepolicy.h.
// The program is `$CANDEIA_OPENCODE` when set (tests point it at a fake executable), else `opencode` from PATH.
class OpenCodeClient : public AgentClient {
    Q_OBJECT

public:
    explicit OpenCodeClient(QObject *parent = nullptr) : AgentClient(parent) {}

    QString program() const override { return QStringLiteral("opencode"); }
    AgentSession *openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) override;
    // `opencode --version` (missing, or a version the app was not proven on) and `opencode auth list --standalone` (no account).
    // Both run with `--standalone` where they take it: without it the program leaves a shared background server running.
    void checkSetup(std::function<void(const AgentSetup &)> done) override;
};

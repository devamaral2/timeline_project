#pragma once

#include "agentsession.h"
#include "claudecode.h"

// Claude Code behind the common client (spec #501, ADR 0089): the protocol of `claude` stays in ClaudeCode / ClaudeProcess /
// ClaudeLiveSession; this is the one place that tells the chat how to open a session with it and whether it can be used.
class ClaudeAgentClient : public AgentClient {
    Q_OBJECT

public:
    explicit ClaudeAgentClient(ClaudeCode *code, QObject *parent = nullptr) : AgentClient(parent), m_code(code) {}

    QString program() const override { return QStringLiteral("claude"); }
    AgentSession *openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) override;
    void checkSetup(std::function<void(const AgentSetup &)> done) override;
    ClaudeCode *code() const { return m_code; }

private:
    ClaudeCode *m_code;
};

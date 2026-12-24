#include "claudeagent.h"

#include "claudelive.h"

AgentSession *ClaudeAgentClient::openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) {
    ClaudeStartOptions start;
    start.cwd = options.cwd;
    start.resumeId = options.resumeId;
    start.fork = options.fork;
    start.sessionId = options.sessionId;
    start.name = options.name;
    start.useWorktree = options.useWorktree;
    start.worktree = options.worktree;
    start.model = options.model;
    start.effort = options.effort;
    start.permissionMode = options.permissionMode;
    return new ClaudeLiveSession(m_code, conversation, start, parent);
}

void ClaudeAgentClient::checkSetup(std::function<void(const AgentSetup &)> done) {
    m_code->checkSetup([done = std::move(done)](const ClaudeSetup &setup) {
        AgentSetup out;
        out.state = setup.state == ClaudeSetup::Ready     ? AgentSetup::Ready
                    : setup.state == ClaudeSetup::Missing ? AgentSetup::Missing
                                                          : AgentSetup::NotLoggedIn;
        out.version = setup.version;
        done(out);
    });
}

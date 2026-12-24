#pragma once

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QPointer>
#include <QProcessEnvironment>
#include <QSet>

#include "acpclient.h"
#include "agentsession.h"
#include "claudeasks.h"
#include "claudeconversation.h"

// How a program that speaks the Agent Client Protocol is started and what it needs before a conversation may open. Everything
// that is one program's own (OpenCode's configuration, its versions, its login) is in here, so AcpSession knows none of it.
struct AcpLaunch {
    // The row of AgentPrograms.
    QString program;
    QString executable;
    QStringList arguments;
    QProcessEnvironment environment;
    // What to run in a terminal to sign in.
    QString loginCommand;
    // The versions the app was proven on: any other is refused.
    std::function<bool(const QString &version)> versionServes;
    // Before the first session is opened: calls `done` with "" when the program will ask before it acts, else the reason it
    // cannot be made to. A program with no such check leaves it empty and is NOT trusted by that: ADR 0089 requires one.
    std::function<void(const QString &folder, std::function<void(const QString &reason)> done)> gate;
    // An error of the program that means "sign in".
    std::function<bool(int code, const QString &message)> isAuthError;
};

// A conversation with a program over ACP (ADR 0089): the process of `opencode acp` behind the common session of the chat. It
// puts what the program tells (text as it streams, tools and their results, thoughts) into the conversation, turns each
// `session/request_permission` into a card and the answer into the option the program offered, and ends a turn from the
// prompt's own answer.
//
// It never approves on its own: a permission waits for the person; a request it cannot show, a cancel, the end of the process
// and the closing of the tab are all answered with "cancelled", never with an allow. And it does not trust the program to have
// asked: a tool of a kind that changes things that ends without an allowed request stops the session (`permission` error).
class AcpSession : public AgentSession {
    Q_OBJECT

public:
    AcpSession(const AcpLaunch &launch, ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent = nullptr);
    ~AcpSession() override;

    QString send(const QString &text, const QList<ClaudeImage> &images = {}) override;
    QList<QPair<QString, QString>> retry() override;
    void interrupt() override;
    void removeQueued(const QString &uuid) override;
    void close() override;
    void setHeld(bool held) override;
    void start() override;
    void prepare() override;

    QString state() const override;
    bool running() const override { return m_turnOpen || !m_outbox.isEmpty(); }
    bool alive() const override { return m_client && m_client->alive(); }
    qint64 pid() const override { return m_pid; }
    qint64 startedAtMs() const override { return m_startedAtMs; }
    QString sessionId() const override { return m_sessionId; }
    bool confirmed() const override { return m_confirmed; }
    bool ready() const override { return m_ready; }
    bool turnOpen() const override { return m_turnOpen; }
    QVariantList queue() const override;
    QVariantMap error() const override { return m_error; }
    QVariantMap usage() const override { return m_usage; }
    int retryableTurns() const override { return int(m_failed.size()); }

    ClaudeAsks *asks() override { return &m_asks; }

    bool announced() const override { return m_ready; }
    QVariantList commands() const override { return m_commands; }
    QVariantList models() const override;
    QString modelValue() const override { return m_pendingModel.isEmpty() ? m_model : m_pendingModel; }
    QString effort() const override { return m_effort; }
    void setModel(const QString &value) override;
    void setEffort(const QString &level) override;

private:
    struct Outgoing {
        QString uuid;
        QString text;
        QList<ClaudeImage> images;
        bool shown = false; // already drawn as a turn
    };
    struct Ask {
        QJsonValue rpcId;
        QString toolCallId;
        QString allowOption;
        QString rejectOption;
    };

    void ensureProcess();
    void onInitialized(const QJsonValue &result, const QJsonObject &error);
    void openSession();
    void onSessionOpened(const QString &method, const QJsonValue &result, const QJsonObject &error);
    void applyConfig(const QJsonArray &options);
    void pump();
    void beginTurn(Outgoing message);
    void onPromptResult(const QJsonValue &result, const QJsonObject &error);
    void onNotification(const QString &method, const QJsonObject &params);
    void onUpdate(const QJsonObject &update);
    void onRequest(const QJsonValue &id, const QString &method, const QJsonObject &params);
    void onPermission(const QJsonValue &id, const QJsonObject &params);
    void onReply(const QString &requestId, const QJsonObject &body);
    void onFinished(AcpClient *client, int exitCode, const QString &error);
    void answerPendingAsks();
    void flushReplayPrompt();
    void endReplayTurn();
    void toolStarted(const QJsonObject &call);
    void toolUpdated(const QJsonObject &call);
    void fail(const QString &kind, const QString &detail, const QString &errorCode, bool retryable = true);
    void failMessages(const QString &errorCode);
    void drawFailed(const Outgoing &message, const QString &errorCode);
    void stopProcess();
    void setPid(qint64 pid);
    void setConfigOption(const QString &configId, const QString &value, const QString &what);
    void commit();

    AcpLaunch m_launch;
    QPointer<ClaudeConversation> m_conversation;
    AgentOpenOptions m_options;
    QPointer<AcpClient> m_client;
    ClaudeAsks m_asks;

    QString m_sessionId;
    QString m_version;
    QJsonObject m_capabilities;
    QList<Outgoing> m_outbox;      // not sent yet (a message behind a running turn waits here, undrawn)
    QList<Outgoing> m_failed;      // what "try again" sends
    Outgoing m_current;            // the message of the turn that runs
    QString m_turnId;
    QHash<QString, Ask> m_asked;   // by the id of the card
    QSet<QString> m_allowedCalls;  // tool calls the person allowed here
    QHash<QString, QString> m_toolKinds;
    QSet<QString> m_completed;
    int m_cardCounter = 0;
    int m_replayCounter = 0;

    QVariantMap m_error;
    QVariantMap m_usage;
    QVariantList m_commands;
    QVariantList m_modelList;
    QString m_model, m_pendingModel, m_modelId;
    QString m_effort, m_effortId;
    QStringList m_effortValues;
    QString m_thought;
    qint64 m_contextUsed = 0, m_contextWindow = 0;
    double m_cost = 0;
    qint64 m_pid = 0;
    qint64 m_startedAtMs = 0;
    qint64 m_turnStartedMs = 0;
    bool m_turnOpen = false;
    bool m_ready = false;
    bool m_confirmed = false;
    bool m_held = false;
    bool m_closed = false;
    bool m_interrupted = false;
    QList<QPointer<AcpClient>> m_stopped; // processes the app ended on purpose: what they leave behind is not a failure
    QString m_stderr;
    bool m_replaying = false;
    bool m_dropReplay = false;
    bool m_opening = false;
    QString m_replayUser;
    bool m_replayTurnOpen = false;
};

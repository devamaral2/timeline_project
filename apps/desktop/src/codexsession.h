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

// How `codex app-server` is started and what is checked in the machine before a conversation may open (ADR 0092). Everything that
// is Codex's own is here or in codexpolicy.h, so CodexSession knows no setting by name.
struct CodexLaunch {
    // The row of AgentPrograms.
    QString program;
    QString executable;
    QStringList arguments;
    QProcessEnvironment environment;
    // What to run in a terminal to sign in.
    QString loginCommand;
    // The files the program reads before it asks: "" when none of them lets a tool run without a question, else why ("rules").
    // A launch with no such check is not opened: ADR 0089 requires one.
    std::function<QString(const QString &folder)> rulesGate;
};

// A conversation with the Codex of this computer, over `codex app-server` (JSON-RPC on the standard input and output: the wire of
// AcpClient, the protocol of Codex): the thread is the session, a turn is `turn/start`. It puts what Codex tells (text as it
// streams, commands and file changes and their results, thoughts) into the conversation, turns each approval request into a
// card and the answer into `accept` or `decline`, and ends a turn from `turn/completed`.
//
// It never approves on its own: a request waits for the person; a request it does not know, one of another thread, a cancel,
// the end of the process and the closing of the tab are answered with a refusal. The app sends the policy of codexpolicy.h in
// thread/start, thread/resume and every turn/start, checks that the program says it is in force, and does not trust the program
// to have asked: an item that does something here and ends without an approval the person gave stops the session (`ranUnasked`).
class CodexSession : public AgentSession {
    Q_OBJECT

public:
    CodexSession(const CodexLaunch &launch, ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent = nullptr);
    ~CodexSession() override;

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
    QString sessionId() const override { return m_threadId; }
    bool confirmed() const override { return m_confirmed; }
    bool ready() const override { return m_ready; }
    bool turnOpen() const override { return m_turnOpen; }
    QVariantList queue() const override;
    QVariantMap error() const override { return m_error; }
    QVariantMap usage() const override { return m_usage; }
    int retryableTurns() const override { return int(m_failed.size()); }

    ClaudeAsks *asks() override { return &m_asks; }

    bool announced() const override { return m_ready; }
    QVariantList commands() const override { return {}; }
    QVariantList models() const override;
    QString modelValue() const override { return m_model; }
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
        QString itemId;
        bool canAccept = false;
    };

    void ensureProcess();
    void onInitialized(const QJsonValue &result, const QJsonObject &error);
    void checkAccount();
    void checkConfig();
    void checkHooks();
    void openThread();
    void onThreadOpened(const QString &method, const QJsonValue &result, const QJsonObject &error);
    void loadModels();
    void becomeReady();
    void replayHistory(const QJsonArray &turns);
    void pump();
    void beginTurn(Outgoing message);
    void onTurnStarted(const QJsonValue &result, const QJsonObject &error);
    void onTurnCompleted(const QJsonObject &turn);
    void onNotification(const QString &method, const QJsonObject &params);
    void onItemStarted(const QJsonObject &item);
    void onItemCompleted(const QJsonObject &item);
    void onRequest(const QJsonValue &id, const QString &method, const QJsonObject &params);
    void onApproval(const QJsonValue &id, const QString &method, const QJsonObject &params);
    void onReply(const QString &requestId, const QJsonObject &body);
    void onFinished(AcpClient *client, int exitCode, const QString &error);
    void answerPendingAsks();
    void fail(const QString &kind, const QString &detail, const QString &errorCode, bool retryable = true);
    void stopProcess();
    void setPid(qint64 pid);
    void commit();
    void sendInterrupt();
    TraceEntry entryOf(const QJsonObject &item) const;

    CodexLaunch m_launch;
    QPointer<ClaudeConversation> m_conversation;
    AgentOpenOptions m_options;
    QPointer<AcpClient> m_client;
    ClaudeAsks m_asks;

    QString m_threadId;
    QString m_version;
    QString m_provider;
    QList<Outgoing> m_outbox;
    QList<Outgoing> m_failed;
    Outgoing m_current;
    QString m_turnId;       // the id of the turn in the conversation (the uuid of the message)
    QString m_codexTurnId;  // the id Codex gave it
    QHash<QString, Ask> m_asked;          // by the id of the card
    QSet<QString> m_allowedItems;         // items the person allowed here
    QSet<QString> m_streamedItems;        // agent messages whose text came in deltas
    QSet<QString> m_completed;
    int m_cardCounter = 0;

    QVariantMap m_error;
    QVariantMap m_usage;
    QVariantList m_modelList;
    QHash<QString, QStringList> m_efforts; // by model
    QString m_model;
    QString m_effort;
    QString m_thought;
    qint64 m_contextUsed = 0, m_contextWindow = 0, m_lastInput = 0, m_lastOutput = 0, m_lastCached = 0;
    qint64 m_pid = 0;
    qint64 m_startedAtMs = 0;
    qint64 m_turnStartedMs = 0;
    bool m_turnOpen = false;
    bool m_ready = false;
    bool m_confirmed = false;
    bool m_held = false;
    bool m_closed = false;
    bool m_interrupted = false;
    bool m_interruptSent = false;
    bool m_opening = false;
    QList<QPointer<AcpClient>> m_stopped;
    QString m_stderr;
};

#pragma once

#include <QByteArray>
#include <QJsonArray>
#include <QList>
#include <QPointer>
#include <QTimer>

#include "agentsession.h"
#include "claudeasks.h"
#include "claudeconversation.h"
#include "localchatstore.h"
#include "localmodels.h"

class LlamaHost;
class QNetworkReply;
struct LlamaReady;

// The `llama-server` of this computer behind the common client (spec #524, ticket #530, ADR 0091): program `local-model`. The chat is
// pure: no tools, no folder, no files. Every turn sends the history that fits the model's context and the answer comes back word
// by word. The program, the key and the process are the host's (`LlamaHost`); this only knows which model each session talks to.
class LocalModelClient : public AgentClient {
    Q_OBJECT

public:
    explicit LocalModelClient(LlamaHost *host, QObject *parent = nullptr) : AgentClient(parent), m_host(host) {}

    QString program() const override { return QStringLiteral("local-model"); }
    AgentSession *openSession(ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent) override;
    // Is `llama-server` there and a build the app uses. Not a login: there is none.
    void checkSetup(std::function<void(const AgentSetup &)> done) override;
    // The history of the session is kept on this computer: without it the conversation is only read, from the API.
    bool canResume(const QString &sessionId) const override;
    // A new chat needs a model that is already on this computer (#531 downloads them).
    bool offered() const override;
    LlamaHost *host() const { return m_host; }

private:
    LlamaHost *m_host;
};

// One conversation with one model at a time (the model can be changed between messages: the history goes on). It never starts the
// program before there is a message to answer, and holds the host's lease only while a turn runs, so the model leaves the memory
// when the person stops using it.
class LocalModelSession : public AgentSession {
    Q_OBJECT

public:
    LocalModelSession(LlamaHost *host, ClaudeConversation *conversation, const AgentOpenOptions &options, QObject *parent = nullptr);
    ~LocalModelSession() override;

    QString send(const QString &text, const QList<ClaudeImage> &images = {}) override;
    // `send` with the id of the turn chosen by the caller (the web asked for it from afar, ADR 0093: its id is the one the API holds).
    QString sendAs(const QString &uuid, const QString &text);
    // Where a turn stands, from here: "queued" (waits for the turn before), "open" (running now) or what was kept for it
    // (`completed`, `interrupted`, `failed`); "" when this session never had it.
    QString turnStatus(const QString &uuid) const;
    // What the model has answered of that turn so far (all of it once it ended).
    QString turnAnswer(const QString &uuid) const;
    // Stops that turn: the one that runs is interrupted, one that waits is taken out. False when it is neither.
    bool stopTurn(const QString &uuid);
    // The id of the model that answers the turn that runs, or the next one.
    QString turnModelId() const { return m_turnOpen ? m_turnModelId : m_modelId; }
    QList<QPair<QString, QString>> retry() override;
    void interrupt() override;
    void removeQueued(const QString &uuid) override;
    void close() override;
    void setHeld(bool held) override;
    void start() override;
    void prepare() override {}

    QString state() const override;
    bool running() const override { return m_turnOpen || !m_outbox.isEmpty(); }
    bool alive() const override;
    qint64 pid() const override { return 0; }
    qint64 startedAtMs() const override { return m_startedAtMs; }
    QString sessionId() const override { return m_sessionId; }
    bool confirmed() const override { return !m_chat.turns.isEmpty(); }
    bool ready() const override { return !m_opening; }
    bool turnOpen() const override { return m_turnOpen; }
    bool opening() const override { return m_opening; }
    QVariantList queue() const override;
    QVariantMap error() const override { return m_error; }
    QVariantMap usage() const override { return m_usage; }
    int retryableTurns() const override { return int(m_failed.size()); }

    ClaudeAsks *asks() override { return &m_asks; }

    bool announced() const override { return true; }
    QVariantList commands() const override { return {}; }
    QVariantList models() const override;
    QString modelValue() const override { return m_modelId; }
    QString effort() const override { return m_effort; }
    void setModel(const QString &value) override;
    void setEffort(const QString &level) override;

    // How many older turns were left out of the last request because the model's context could not hold them.
    int droppedTurns() const { return m_dropped; }

    // What every request tells the model first: where it runs and what it cannot do here. Without it a model answers from its training,
    // that it runs in the cloud of the company that made it.
    static QString instructions(const QString &modelName);
    // The bound on the number of tokens of a text that needs no answer from the server: no token is shorter than a byte.
    static qint64 tokenBound(const QString &text);
    // The room kept for the answer and for what the template adds around the messages, in tokens, for a context of `window`.
    static qint64 answerReserve(qint64 window);
    static constexpr qint64 kTemplateMargin = 64;

private:
    struct Outgoing {
        QString uuid;
        QString text;
        bool shown = false; // already drawn as a turn
    };
    struct Pair {
        QString user;
        QString assistant;
    };

    void pump();
    void beginTurn(Outgoing message);
    void opened(int seq, const LlamaReady &ready);
    void prepareRequest(int seq);
    void fit(int seq, const QList<Pair> &pairs, const QString &question, std::function<void(int dropped, int verdict)> done);
    void narrow(int seq, const QList<Pair> &pairs, const QString &question, int low, int high, std::function<void(int, int)> done);
    // 1 it fits, 0 it does not, -1 the server could not be asked (it is gone).
    void fits(int seq, const QList<Pair> &pairs, int dropped, const QString &question, std::function<void(int)> done);
    void sendRequest(int seq, const QJsonArray &messages);
    void readStream(int seq);
    void requestFinished(int seq);
    void deltaContent(const QString &text);
    void finishTurn(bool interrupted);
    void fail(const QString &kind, const QString &detail, const QString &errorCode, bool retryable = true);
    void failFromReply(const QString &kind, const QString &detail, const QString &errorCode);
    void endOpenTurn(bool failed, bool interrupted, const QString &errorCode);
    void giveBackLease();
    void saveHistory();
    void commit();
    void commitSoon();
    QList<Pair> pairsOf() const;
    // The instructions, the history from the pair `dropped` on, and the question.
    QJsonArray messagesOf(const QList<Pair> &pairs, int dropped, const QString &question) const;
    const LocalModel *model() const { return LocalModels::find(m_modelId); }

    LlamaHost *m_host;
    QPointer<ClaudeConversation> m_conversation;
    AgentOpenOptions m_options;
    ClaudeAsks m_asks;

    QString m_sessionId;
    QString m_modelId;
    LocalChatStore::Chat m_chat; // what was said, kept on this computer
    QList<Outgoing> m_outbox;
    QList<Outgoing> m_failed;
    Outgoing m_current;
    QString m_turnId;
    int m_seq = 0; // each turn is its own number: an answer that arrives for an older one is dropped
    QPointer<QNetworkReply> m_reply;
    QByteArray m_buffer;
    QString m_answer;
    QString m_thought;
    QString m_finish;
    qint64 m_promptTokens = -1;
    qint64 m_completionTokens = -1;
    qint64 m_turnStartedMs = 0;
    qint64 m_startedAtMs = 0;
    int m_dropped = 0;
    int m_contextTokens = 0;
    QStringList m_efforts;
    QString m_effort;
    QVariantMap m_error;
    QVariantMap m_usage;
    bool m_turnOpen = false;
    bool m_opening = false;
    bool m_leased = false;
    bool m_held = false;
    bool m_closed = false;
    bool m_interrupted = false;
    bool m_started = false;
    QString m_streamError;
    QString m_turnModelId;
    QTimer m_commitTimer;
};

#pragma once

#include <QHash>
#include <QList>
#include <QObject>
#include <QPointer>
#include <QSet>
#include <QString>
#include <QTimer>
#include <functional>

#include "apiclient.h"
#include "localmodelclient.h"

class LlamaHost;
class LocalChatReporter;
class Session;

// Runs, on this computer, what the person asked from the web (spec #524, ADR 0093): a message to a model that is here. It has no screen:
// the turn is a `LocalModelSession` without a conversation behind it, and its progress goes to the API as any other local chat does
// (`LocalChatReporter`, program `local-model`), so the web follows it as it follows the turns made in the window.
//
//  - One long poll of the orders at a time (`ApiClient::pollMachineOrders`, about 25 s), again at once when it ends, after a wait that
//    doubles to a minute when it fails. Nothing is polled before the person signs in, and a sign-out or another account throws away what
//    was running without telling the API about it (the account that started it is no longer the one that is signed in).
//  - An order runs only after the API's "yes" (`acceptMachineOrder`): an order that expired, or that the person cancelled, never runs. An
//    order whose "yes" could not be asked is asked again, because the poll brings it again; the same turn never runs twice.
//  - A turn order opens the session of the order (it resumes it when its history is on this computer, `LocalChatStore`), sends the message
//    with the turn id of the order and reports `preparing`, `running` with the text so far about every second, and how it ended. What
//    goes wrong is a `failed` turn with a reason a person can read; nothing is ever downloaded or installed from here (the
//    `llama-server` program is installed in the window, with the person's OK).
//  - A stop order stops that turn; the text said so far stays.
//  - A conversation that is open in a tab of the window is not touched from here: the turn fails with a reason, so two sessions never
//    write the same history.
class RemoteTurnRunner : public QObject {
    Q_OBJECT

public:
    RemoteTurnRunner(ApiClient *api, Session *session, LlamaHost *host, LocalChatReporter *reporter, const QString &machineId,
                     QObject *parent = nullptr);
    ~RemoteTurnRunner() override;

    // Whether a tab of the window holds that session (a conversation made or resumed there).
    void setHolds(std::function<bool(const QString &sessionId)> holds) { m_holds = std::move(holds); }

    // Turns that run or wait here now.
    int running() const;

    // How a person reads what went wrong (the text of a `failed` turn). `kind` is the one of `LocalModelSession::error()`.
    static QString readableFailure(const QString &kind, const QString &detail);

    // The wait between two polls, the first wait after a failure (it doubles up to a minute) and how often a turn that runs is
    // reported; tests shorten them.
    void setPollGap(int milliseconds) { m_gapMs = milliseconds; }
    void setRetryInterval(int milliseconds) { m_retryBase = milliseconds; }
    void setProgressInterval(int milliseconds) { m_progress.setInterval(milliseconds); }
    static constexpr int kGapMs = 250;
    // The gap when the poll brought nothing but folder requests: it brings the one that is still being answered at once.
    static constexpr int kFolderGapMs = 500;
    static constexpr int kRetryMs = 5 * 1000;
    static constexpr int kRetryMaxMs = 60 * 1000;
    static constexpr int kProgressMs = 1000;

signals:
    // A turn of the web ended here (tests wait for it).
    void turnEnded(const QString &turnId, const QString &status);
    // A folder request came in the poll (ADR 0102, `RemoteFolders` answers it). It has no "yes" to ask, and comes in every poll until it
    // is answered, so the same one is emitted again.
    void folderRequested(const MachineOrder &order);

private:
    struct Run {
        QString turnId;
        QString message;
        QString projectId;
        QString modelName;
        QString startedAt;
        QString lastStatus;
        QString lastAnswer;
        bool stopped = false; // the web stopped it
    };
    struct Chat {
        QString sessionId;
        QPointer<LocalModelSession> session;
        QList<Run> runs; // in the order they were sent
    };

    void onSession();
    void poll();
    void polled(int generation, const ApiReply<QList<MachineOrder>> &reply);
    void drain(int generation);
    void accepted(int generation, const MachineOrder &order, const ApiReply<MachineOrderAcceptance> &reply);
    void begin(const MachineOrder &order);
    void stop(const MachineOrder &order);
    void failBeforeStart(const MachineOrder &order, const QString &modelName, const QString &reason);
    void tell(const QString &sessionId, const Run &run, const QString &status, const QString &answer, qint64 inputTokens = -1,
              qint64 outputTokens = -1, bool final = false);
    void tick();
    void ended(const QString &sessionId);
    void discard(const QString &sessionId);
    void dropEverything();
    void later(int milliseconds);

    ApiClient *m_api;
    Session *m_session;
    LlamaHost *m_host;
    LocalChatReporter *m_reporter;
    QString m_machineId;
    std::function<bool(const QString &)> m_holds;
    QString m_account;
    int m_generation = 0;
    bool m_polling = false;
    int m_gapMs = kGapMs;
    int m_retryBase = kRetryMs;
    int m_retryNow = 0;
    QList<MachineOrder> m_incoming; // delivered, not yet answered with the API's "yes"
    bool m_draining = false;
    QSet<qint64> m_handled; // orders that were accepted: never run twice
    QSet<QString> m_turns;  // turn ids that were started here
    QHash<QString, Chat> m_chats;
    QTimer m_progress;
    QTimer m_wait;
};

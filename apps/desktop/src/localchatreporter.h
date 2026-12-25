#pragma once

#include <QList>
#include <QObject>
#include <QSet>
#include <QSettings>
#include <QString>
#include <QTimer>

#include "apiclient.h"

class Session;
class Workspace;

// Tells the API how the conversations with the programs of this computer (Claude Code, OpenCode: AgentPrograms) are going
// (ticket 288, ADR 0032, ADR 0089). A conversation is its program and its session id: two programs never share one, in the
// calls, in what is kept and in the signals.
// one object for every local chat of the window, behind `Chat::setLocalReporter`. The chat hands it the
// state of a turn each time it changes (`report`) and it takes care of the rest:
//
//  - one `PUT /api/requests/local/{sessionId}` at a time, the turns that changed in the order they were
//    made (at most 8 a call, the body kept under the gateway's ceiling), so a status reaches the card as
//    soon as it changes and a turn is never sent twice by two calls in flight;
//  - the API's answer is the truth about a turn it closed (a final status never reopens): ours follows it;
//  - a network failure, a 5xx, a 408 or a 429 keeps what was not accepted and sends it again, in order, a
//    little later (the delay doubles up to a minute; what a 429 asks is waited out whatever happens
//    meanwhile); a 401 waits for the session (the app's own expiry flow);
//  - any other 4xx refuses those turns for good: they are dropped and not told again, and `refused` says so;
//  - the turn that is still open is sent again about once a minute (the sign of life: the API closes a
//    turn as interrupted after five minutes of silence);
//  - what is not settled (an open turn, or one the API has not accepted) is kept in the local settings under
//    the account, and at the next sign-in a turn left open by a previous run is reported `interrupted`.
//
// Texts leave the computer trimmed to the API's ceilings and without the secrets it can recognise.
class LocalChatReporter : public QObject {
    Q_OBJECT

public:
    LocalChatReporter(ApiClient *api, Session *session, Workspace *workspace, QSettings *settings, QObject *parent = nullptr);

    // The state of one turn of a conversation, as it is now: replaces what is known of that turn (by id).
    // `projectId` goes in every call (the API ignores it after the first). A turn that is already final
    // never changes, and `preparing` never takes a turn back from `running` or `waiting`.
    // `title` is the name the person gave the session, if any: it names the task the API makes with the
    // first call (it is not sent again afterwards). Without one the API titles the task itself.
    void report(const QString &program, const QString &sessionId, const QString &projectId, const LocalTurnReport &turn,
                const QString &title = {});
    // Ends the turn that is still open in that conversation, as `status` says (cancelled, interrupted ...).
    void closeOpenTurns(const QString &program, const QString &sessionId, const QString &status);
    // The task the API made for the conversation ("" until it answered the first call).
    QString taskIdOf(const QString &program, const QString &sessionId) const;
    bool hasOpenTurn(const QString &program, const QString &sessionId) const;
    // How many turns the API has not accepted yet.
    int unsent() const;

    // This computer's id (`MachineReporter::machineId`): the API requires it in every report of the program `local-model`, which is the
    // only one that carries it. Without one those turns wait here, not sent, instead of being refused for good.
    void setMachineId(const QString &machineId);

    // How often an open turn is sent again (a minute; tests shorten it).
    void setHeartbeatInterval(int milliseconds) { m_heartbeat.setInterval(milliseconds); }
    // The first wait after a failure (it doubles up to a minute; tests shorten it).
    void setRetryInterval(int milliseconds) { m_retryBase = milliseconds; }
    static constexpr int kHeartbeatMs = 60 * 1000;
    static constexpr int kRetryMs = 5 * 1000;
    static constexpr int kRetryMaxMs = 60 * 1000;

    // What leaves the computer: the API's ceilings (LOCAL_CHAT_LIMITS) and the secrets it recognises.
    static QString redacted(const QString &text);
    static LocalTurnReport clamped(const LocalTurnReport &turn);

signals:
    // The API answered the first call: the conversation is this task.
    void taskIdentified(const QString &program, const QString &sessionId, const QString &taskId);
    // The API refused, for good, what was told of this conversation (a project that is not the user's...).
    void refused(const QString &program, const QString &sessionId);

private:
    struct Entry {
        LocalTurnReport turn;
        int revision = 0;
        bool dirty = false;
    };
    struct Chat {
        QString program;
        QString sessionId;
        QString projectId;
        QString taskId;
        QList<Entry> turns;
        QString title; // only for the first call
    };

    Chat *chatOf(const QString &program, const QString &sessionId);
    const Chat *chatOf(const QString &program, const QString &sessionId) const;
    void pump();
    void sendNow();
    void answered(const QString &program, const QString &sessionId, const QList<QPair<QString, int>> &sent,
                  const ApiReply<LocalChatResult> &reply);
    void prune();
    void beat();
    void adoptAccount();
    void load();
    void save();
    QString storageKey(const QString &account) const;

    ApiClient *m_api;
    Session *m_session;
    Workspace *m_workspace;
    QSettings *m_settings;
    QList<Chat> m_chats;
    QString m_account;
    QString m_machineId;
    bool m_inFlight = false;
    bool m_rateLimited = false; // the retry that is running is the wait a 429 asked for
    QSet<QString> m_refused;    // turns the API refused for good
    int m_retryBase = kRetryMs;
    int m_retryNow = 0;
    QTimer m_retry;
    QTimer m_heartbeat;
};

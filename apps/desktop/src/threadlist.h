#pragma once

#include <QHash>
#include <QList>
#include <QObject>
#include <QSet>
#include <QTimer>
#include <QVariantList>
#include <functional>

#include "apiclient.h"
#include "session.h"
#include "workspace.h"

// The threads the left bar shows (context object `threads`): GET /api/threads, sorted into the drawers of the list
// (Awaiting review, Reserved, Routines, Finished) by their situation (ADR 0045, see drawers.h), and the ones with a
// run in progress for the execution drawer. The server names a project only by its id: the names and marks come from
// GET /api/projects, asked again when a thread has a project this list does not know.
// It owns the polling: the API has no push, so it asks again every 3 s while
// anything runs, every 30 s when idle, never while the window is inactive,
// and at once when something changes a thread (Workspace::tasksChanged).
//
// The person changes the situation of a thread with `setSituation`: the card moves at once, and goes back when the
// server refuses.
//
// The search text is Workspace::sidebarSearch. A query filters the threads
// by title and project name and opens the drawers that have matches; clearing
// it gives back the open/closed choice the user made.
class ThreadList : public QObject {
    Q_OBJECT
    // Rows of the list: {id, title (empty until something names the thread), kind ("chat" | "local" | "run" |
    // "routine"), status (a word of Wording.statusWord, empty for a routine that never ran), situation, openable (it
    // has a conversation to open), scheduled, awaitingActivation, program (of a local chat), projectName, personal,
    // projectGlyph, projectHue, when (Agenda::momentOf the latest activity)}.
    Q_PROPERTY(QVariantList reviewRows READ reviewRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList reservedRows READ reservedRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList routineRows READ routineRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList finishedRows READ finishedRows NOTIFY rowsChanged)
    // Whether each list drawer is drawn open: the user's choice, or forced open
    // while a search has matches inside it.
    Q_PROPERTY(bool reservedOpen READ reservedOpen NOTIFY openChanged)
    Q_PROPERTY(bool routinesOpen READ routinesOpen NOTIFY openChanged)
    Q_PROPERTY(bool finishedOpen READ finishedOpen NOTIFY openChanged)
    Q_PROPERTY(bool searching READ searching NOTIFY openChanged)
    // Execution runs {id, title, kind, status, openable, projectName, personal, projectGlyph, projectHue}.
    Q_PROPERTY(QVariantList runRows READ runRows NOTIFY runsChanged)
    Q_PROPERTY(QVariantList visibleRunRows READ visibleRunRows NOTIFY runsChanged)
    Q_PROPERTY(int runCount READ runCount NOTIFY runsChanged)
    Q_PROPERTY(int runExtra READ runExtra NOTIFY runsChanged)
    // No thread in the list at all / a search that matches none; the first answer has
    // arrived; the last refresh failed (the old rows stay).
    Q_PROPERTY(bool empty READ empty NOTIFY rowsChanged)
    Q_PROPERTY(bool noMatches READ noMatches NOTIFY rowsChanged)
    Q_PROPERTY(bool loaded READ loaded NOTIFY statusChanged)
    Q_PROPERTY(bool failed READ failed NOTIFY statusChanged)
    // The server refused the last change of situation, until the next one (or for a few seconds).
    Q_PROPERTY(bool changeFailed READ changeFailed NOTIFY changeFailedChanged)

public:
    using Clock = std::function<QDateTime()>;
    struct Polling {
        int activeMs = 3000; // something runs
        int idleMs = 30000;  // nothing is
    };
    // How long to wait after a refresh; 0 means do not poll (window inactive).
    static int pollIntervalMs(bool anythingRunning, bool windowActive, const Polling &polling);
    // The situations a person can choose, in the order the menu offers them (`routines` is the server's).
    Q_INVOKABLE static QStringList choices();

    // `session` is optional: with one, the list starts when the user signs in
    // and empties when they sign out; without, call start().
    ThreadList(ApiClient *api, Workspace *workspace, Session *session = nullptr, QObject *parent = nullptr);

    QVariantList reviewRows() const { return m_reviewRows; }
    QVariantList reservedRows() const { return m_reservedRows; }
    QVariantList routineRows() const { return m_routineRows; }
    QVariantList finishedRows() const { return m_finishedRows; }
    bool reservedOpen() const { return drawerOpen("threads.reserved", m_reservedRows); }
    bool routinesOpen() const { return drawerOpen("threads.routines", m_routineRows); }
    bool finishedOpen() const { return drawerOpen("threads.finished", m_finishedRows); }
    bool searching() const { return !query().isEmpty(); }
    QVariantList runRows() const { return m_runRows; }
    QVariantList visibleRunRows() const;
    int runCount() const { return int(m_runRows.size()); }
    int runExtra() const;
    bool empty() const { return m_loaded && m_listedCount == 0; }
    bool noMatches() const;
    bool loaded() const { return m_loaded; }
    bool failed() const { return m_failed; }
    bool changeFailed() const { return m_changeFailed; }

    // Any thread of the last answer with a run in progress (3 s polling). One that waits for the person is not: nothing
    // changes until they answer.
    bool anythingRunning() const { return m_anythingRunning; }
    int pollInterval() const { return m_timer.isActive() ? m_timer.interval() : 0; }
    void setPolling(const Polling &polling) { m_polling = polling; }
    void setClock(Clock clock) { m_clock = std::move(clock); }

    // Starts asking (and keeps asking). Safe to call again.
    Q_INVOKABLE void start();
    // Stops asking and forgets the threads.
    Q_INVOKABLE void stop();
    // Ask now (at most one question at a time; a second request while one is
    // out is asked again right after it).
    Q_INVOKABLE void refresh();
    // The situation of a thread of the list that the person can change; "" for any other (a thread that is gone or
    // in progress, or one with a schedule that stands).
    Q_INVOKABLE QString changeableSituation(const QString &id) const;
    // Puts a thread in another situation (see `choices`). Does nothing for the one it has, or for a thread that
    // cannot change.
    Q_INVOKABLE void setSituation(const QString &id, const QString &situation);

signals:
    void rowsChanged();
    void openChanged();
    void runsChanged();
    void statusChanged();
    void changeFailedChanged();

private:
    QDateTime now() const { return m_clock ? m_clock() : QDateTime::currentDateTimeUtc(); }
    QString query() const;
    bool drawerOpen(const QString &name, const QVariantList &rows) const;
    void rebuild();
    void schedule();
    void followWindow();
    void answered(const ApiReply<QList<ThreadItem>> &reply, quint64 generation, quint64 question);
    void askProjects();
    QVariantMap rowOf(const ThreadItem &thread) const;

    // A thread the user just started that the server has not listed yet (ticket 285): its card is
    // in the execution drawer as "preparing" from the message on, and the thread of the API takes the
    // row over, by id, once the list has it (in any drawer). `key` is the message's id until `id` (the
    // conversation's, which is the thread's) is known. A card the list never has is given up after a while.
    struct Pending {
        QString key;
        QString id;
        QString title;
        Project project;
        qint64 identifiedAt = 0; // msecs since epoch, 0 while `id` is not known
    };
    static constexpr qint64 kPendingGiveUpMs = 2 * 60 * 1000;
    void pendingStarted(const QString &key, const QString &title, const Project &project);
    void pendingIdentified(const QString &key, const QString &id);
    void pendingFailed(const QString &key);
    bool isListed(const Pending &pending) const;

    // A situation the person chose, which stands for the server's until an answer that was asked after the server
    // took it: a list already on its way still says the old one.
    struct Change {
        QString situation; // what the person wants
        QString sent;      // what the server was told; empty when no call is out
        QString server;    // the last one the server is known to hold, to go back to
        quint64 savedAt = 0; // the last question asked when the server took it, 0 until then
    };
    void sendChange(const QString &id);
    void changeAnswered(const QString &id, bool ok, quint64 generation);
    void setChangeFailed(bool value);
    void put(const QString &id, const QString &situation); // in m_threads

    QList<Pending> m_pending;
    QHash<QString, Change> m_changes; // by thread id
    ApiClient *m_api;
    Workspace *m_workspace;
    Clock m_clock;
    Polling m_polling;
    QTimer m_timer;
    QTimer m_failureTimer;
    QList<ThreadItem> m_threads; // of the last good answer, with the changes of the person on top
    QHash<QString, Project> m_projects; // by id
    QSet<QString> m_missingProjects; // asked for and not there: not asked for again until something changes
    bool m_projectsInFlight = false;
    QVariantList m_reviewRows, m_reservedRows, m_routineRows, m_finishedRows, m_runRows;
    int m_listedCount = 0;
    bool m_running = false;
    bool m_inFlight = false;
    bool m_again = false;
    bool m_anythingRunning = false;
    bool m_loaded = false;
    bool m_failed = false;
    bool m_changeFailed = false;
    bool m_lastSearching = false;
    quint64 m_generation = 0;
    quint64 m_question = 0; // how many times the list was asked for
};

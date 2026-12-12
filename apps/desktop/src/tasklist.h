#pragma once

#include <QList>
#include <QObject>
#include <QTimer>
#include <QVariantList>
#include <memory>
#include <optional>

#include "apiclient.h"
#include "session.h"
#include "workspace.h"

// The tasks the left bar shows (context object `tasks`): the tasks of the agent
// (never the steps), sorted into the four list drawers by their status and
// Situation (ADRs 0023 and 0026, see drawers.h), and the runs in progress for the
// execution drawer.
// It owns the polling: the API has no push, so it asks again every 3 s while
// anything is open, every 30 s when idle, never while the window is inactive,
// and at once when something changes a task (Workspace::tasksChanged).
//
// The search text is Workspace::sidebarSearch. A query filters the tasks
// by title and project name and opens the drawers that have matches; clearing
// it gives back the open/closed choice the user made.
class TaskList : public QObject {
    Q_OBJECT
    // Rows of the list: {id, title, glyph, status, kind, openable, projectName,
    // personal, projectGlyph, projectHue, routeKind, provider}. glyph: "review" | "reviewed" | "bookmarked"
    // (the Situation of a completed task) or else the status itself; routeKind:
    // "hermes" | "provider" | "assistant" for a chat, "type" (the kind is shown)
    // for any other task, which is not `openable`.
    Q_PROPERTY(QVariantList nowRows READ nowRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList continuousRows READ continuousRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList laterRows READ laterRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList doneRows READ doneRows NOTIFY rowsChanged)
    Q_PROPERTY(int continuousCount READ continuousCount NOTIFY rowsChanged)
    Q_PROPERTY(int laterCount READ laterCount NOTIFY rowsChanged)
    Q_PROPERTY(int doneCount READ doneCount NOTIFY rowsChanged)
    // Whether each list drawer is drawn open: the user's choice, or forced open
    // while a search has matches inside it.
    Q_PROPERTY(bool continuousOpen READ continuousOpen NOTIFY openChanged)
    Q_PROPERTY(bool laterOpen READ laterOpen NOTIFY openChanged)
    Q_PROPERTY(bool doneOpen READ doneOpen NOTIFY openChanged)
    Q_PROPERTY(bool searching READ searching NOTIFY openChanged)
    // Execution runs {id, title, projectName, personal, projectGlyph, projectHue, kind, status, glyph, openable}.
    Q_PROPERTY(QVariantList runRows READ runRows NOTIFY runsChanged)
    Q_PROPERTY(QVariantList visibleRunRows READ visibleRunRows NOTIFY runsChanged)
    Q_PROPERTY(int runCount READ runCount NOTIFY runsChanged)
    Q_PROPERTY(int runExtra READ runExtra NOTIFY runsChanged)
    // No chat task at all / a search that matches none; the first answer has
    // arrived; the last refresh failed (the old rows stay).
    Q_PROPERTY(bool empty READ empty NOTIFY rowsChanged)
    Q_PROPERTY(bool noMatches READ noMatches NOTIFY rowsChanged)
    Q_PROPERTY(bool loaded READ loaded NOTIFY statusChanged)
    Q_PROPERTY(bool failed READ failed NOTIFY statusChanged)

public:
    struct Polling {
        int activeMs = 3000; // something is open
        int idleMs = 30000;  // nothing is
    };
    // How long to wait after a refresh; 0 means do not poll (window inactive).
    static int pollIntervalMs(bool anythingOpen, bool windowActive, const Polling &polling);

    // `session` is optional: with one, the list starts when the user signs in
    // and empties when they sign out; without, call start().
    TaskList(ApiClient *api, Workspace *workspace, Session *session = nullptr, QObject *parent = nullptr);

    QVariantList nowRows() const { return m_nowRows; }
    QVariantList continuousRows() const { return m_continuousRows; }
    QVariantList laterRows() const { return m_laterRows; }
    QVariantList doneRows() const { return m_doneRows; }
    int continuousCount() const { return int(m_continuousRows.size()); }
    int laterCount() const { return int(m_laterRows.size()); }
    int doneCount() const { return int(m_doneRows.size()); }
    bool continuousOpen() const;
    bool laterOpen() const;
    bool doneOpen() const;
    bool searching() const { return !query().isEmpty(); }
    QVariantList runRows() const { return m_runRows; }
    QVariantList visibleRunRows() const;
    int runCount() const { return int(m_runRows.size()); }
    int runExtra() const;
    bool empty() const { return m_loaded && m_listedCount == 0; }
    bool noMatches() const { return m_loaded && m_listedCount > 0 && searching() && m_nowRows.isEmpty() && m_continuousRows.isEmpty() && m_laterRows.isEmpty() && m_doneRows.isEmpty(); }
    bool loaded() const { return m_loaded; }
    bool failed() const { return m_failed; }

    // Any task of the last answer that is still open (3 s polling).
    bool anythingOpen() const { return m_anythingOpen; }
    bool windowActive() const { return m_workspace->windowActive(); }
    int pollInterval() const { return m_timer.isActive() ? m_timer.interval() : 0; }
    void setPolling(const Polling &polling) { m_polling = polling; }

    // Starts asking (and keeps asking). Safe to call again.
    Q_INVOKABLE void start();
    // Stops asking and forgets the tasks.
    Q_INVOKABLE void stop();
    // Ask now (at most one question at a time; a second request while one is
    // out is asked again right after it).
    Q_INVOKABLE void refresh();
    // Follows `workspace.windowActive`: inactive stops the polling, active asks at once.

signals:
    void rowsChanged();
    void openChanged();
    void runsChanged();
    void statusChanged();

private:
    QString query() const;
    void rebuild();
    void schedule();
    void followWindow();
    // One refresh asks two things (S32a): the conversations and requests (GET /api/requests: the chat list, whatever store
    // holds them) and, until S32b, the agent tasks that are not requests (cron, deploy) from the task list.
    struct Round {
        std::optional<ApiReply<QList<RequestDto>>> requests;
        std::optional<ApiReply<QList<TaskItem>>> others;
    };
    void answered(const Round &round, quint64 generation);

    // A chat task the user just started that the server has not listed yet (ticket 285): its card is
    // in the execution drawer as "preparing" from the message on, and the task of the API takes the
    // row over, by id, once the list has it (in any drawer). `key` is the message's id until `id` (the
    // conversation's, which is the task's) is known. A card the list never has is given up after a while.
    struct Pending {
        QString key;
        QString id;
        QString title;
        Project project;
        qint64 identifiedAt = 0; // msecs since epoch, 0 while `id` is not known
    };
    static constexpr qint64 kPendingGiveUpMs = 2 * 60 * 1000;
    // The most GET /api/requests answers (its ceiling): a conversation past the newest 50 is not listed.
    static constexpr int kRequestListLimit = 50;
    void pendingStarted(const QString &key, const QString &title, const Project &project);
    void pendingIdentified(const QString &key, const QString &id);
    void pendingFailed(const QString &key);
    bool isListed(const Pending &pending) const;

    QList<Pending> m_pending;
    ApiClient *m_api;
    Workspace *m_workspace;
    Polling m_polling;
    QTimer m_timer;
    QList<TaskItem> m_tasks;  // the requests, then the other agent tasks
    QList<TaskItem> m_others; // the last good answer for those (a failing task list never fails the chat list)
    QVariantList m_nowRows, m_continuousRows, m_laterRows, m_doneRows, m_runRows;
    int m_listedCount = 0;
    bool m_running = false;
    bool m_inFlight = false;
    bool m_again = false;
    bool m_anythingOpen = false;
    bool m_loaded = false;
    bool m_failed = false;
    bool m_lastSearching = false;
    quint64 m_generation = 0;
};

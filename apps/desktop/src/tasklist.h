#pragma once

#include <QList>
#include <QObject>
#include <QSet>
#include <QTimer>
#include <QVariantList>
#include <functional>

#include "apiclient.h"
#include "session.h"
#include "workspace.h"

// The Tasks mode of the left bar (context object `tasks`): the tasks of the person (GET /api/tasks/tracked), sorted
// as the web does (ADR 0047): Open by date on top, then the Reserved, Done and Cancelled drawers by the last change.
// A series is one row, the open occurrence that comes first; a subtask sits under its task while that one is in the
// list. A task without status is only in the agenda.
//
// The search text is Workspace::sidebarSearch (name, project name and tags); it opens the drawers that have matches.
//
// It asks when it starts, when the mode is opened, when something changes a task, when the window becomes active, and
// every 30 s while the mode is open. The clock is injectable for the tests.
class TaskList : public QObject {
    Q_OBJECT
    // Rows {id, title, kind ("common" | "meal" | "sleep" | "training"), priority, tags, projectName, personal,
    // projectGlyph, projectHue, when, late, deadline, rule, subtasks, subtasksDone, subtasksTotal, subtasksOpen}. `when` is
    // Agenda::momentOf the start, or of the deadline of a long task (`deadline`); empty without a date. `rule`
    // {frequency, interval, byWeekday, byMonthDay, byMonth, time} takes its place for an occurrence that follows its
    // series. `subtasks` are {id, title, depth, closed, when, late, deadline}, the ones of a subtask right after it.
    Q_PROPERTY(QVariantList openRows READ openRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList reservedRows READ reservedRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList doneRows READ doneRows NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList cancelledRows READ cancelledRows NOTIFY rowsChanged)
    // Whether each drawer is drawn open: the user's choice, or forced open while a search has matches inside it.
    Q_PROPERTY(bool reservedOpen READ reservedOpen NOTIFY openChanged)
    Q_PROPERTY(bool doneOpen READ doneOpen NOTIFY openChanged)
    Q_PROPERTY(bool cancelledOpen READ cancelledOpen NOTIFY openChanged)
    Q_PROPERTY(bool searching READ searching NOTIFY openChanged)
    // No task at all / a search that matches none; the first answer has arrived; the last refresh failed (the old
    // rows stay).
    Q_PROPERTY(bool empty READ empty NOTIFY rowsChanged)
    Q_PROPERTY(bool noMatches READ noMatches NOTIFY rowsChanged)
    Q_PROPERTY(bool loaded READ loaded NOTIFY statusChanged)
    Q_PROPERTY(bool failed READ failed NOTIFY statusChanged)

public:
    using Clock = std::function<QDateTime()>;

    // One row per series: the open occurrence of the lowest day, else the lowest day of all. A task with no series and
    // an occurrence edited on its own pass as they are.
    static QList<TaskItem> oneRowPerSeries(const QList<TaskItem> &tasks);

    // `session` is optional: with one, the list starts when the user signs in and empties when they sign out;
    // without, call start().
    TaskList(ApiClient *api, Workspace *workspace, Session *session = nullptr, QObject *parent = nullptr);

    QVariantList openRows() const { return m_openRows; }
    QVariantList reservedRows() const { return m_reservedRows; }
    QVariantList doneRows() const { return m_doneRows; }
    QVariantList cancelledRows() const { return m_cancelledRows; }
    bool reservedOpen() const { return drawerOpen("tasks.reserved", m_reservedRows); }
    bool doneOpen() const { return drawerOpen("tasks.done", m_doneRows); }
    bool cancelledOpen() const { return drawerOpen("tasks.cancelled", m_cancelledRows); }
    bool searching() const { return !query().isEmpty(); }
    bool empty() const { return m_loaded && m_tasks.isEmpty(); }
    bool noMatches() const;
    bool loaded() const { return m_loaded; }
    bool failed() const { return m_failed; }

    void setClock(Clock clock) { m_clock = std::move(clock); }
    void setPollMs(int ms) { m_pollMs = ms; }

    Q_INVOKABLE void start();
    Q_INVOKABLE void stop();
    // Ask now (one question at a time; one that arrives meanwhile is asked again right after).
    Q_INVOKABLE void refresh();
    // Folds or unfolds the subtasks of a task. They start unfolded.
    Q_INVOKABLE void toggleSubtasks(const QString &id);

signals:
    void rowsChanged();
    void openChanged();
    void statusChanged();

private:
    QDateTime now() const { return m_clock ? m_clock() : QDateTime::currentDateTimeUtc(); }
    QString query() const;
    bool drawerOpen(const QString &name, const QVariantList &rows) const;
    bool inFront() const { return m_workspace->sidebarMode() == "tasks"; }
    void rebuild();
    void answered(const ApiReply<QList<TaskItem>> &reply, quint64 generation);

    ApiClient *m_api;
    Workspace *m_workspace;
    Clock m_clock;
    int m_pollMs = 30000;
    QTimer m_timer;
    QList<TaskItem> m_tasks; // one per series, none without status
    QSet<QString> m_foldedSubtasks;
    QVariantList m_openRows, m_reservedRows, m_doneRows, m_cancelledRows;
    bool m_running = false;
    bool m_inFlight = false;
    bool m_again = false;
    bool m_loaded = false;
    bool m_failed = false;
    bool m_lastSearching = false;
    quint64 m_generation = 0;
};

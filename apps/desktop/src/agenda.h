#pragma once

#include <QDate>
#include <QDateTime>
#include <QList>
#include <QObject>
#include <QPair>
#include <QTimer>
#include <QVariantList>
#include <functional>

#include "apiclient.h"
#include "session.h"
#include "workspace.h"

// The Agenda mode of the left bar (context object `agenda`): today's planned
// blocks, as the API gives them for the civil day in America/Sao_Paulo (every
// page of `GET /api/tasks?from&to`), oldest start first, with the block that is
// running now marked. The Search text is Workspace::sidebarSearch (title and
// project name).
//
// A block that is itself a chat task opens its conversation on a click; for any
// other block the click asks the server which chats made it and opens the first
// one, or does nothing when there is none. (The web hides chat tasks from its
// agenda; here they are exactly the blocks that link to a conversation.)
//
// It asks when it starts, when something changes a task and when the window
// becomes active; every minute it moves the "current" mark and, on a new day,
// asks for the new day. The clock is injectable for the tests.
class Agenda : public QObject {
    Q_OBJECT
    // Rows {id, title, kind, projectName, personal, projectGlyph, projectHue, allDay, start, end, range,
    // current, linked}; start/end/range are "HH:mm" in Sao Paulo and empty for a
    // day without hour (a block that starts at local midnight).
    Q_PROPERTY(QVariantList rows READ rows NOTIFY rowsChanged)
    // No block at all today / a search that matches none; the first answer has
    // arrived; the last refresh failed (the old rows stay).
    Q_PROPERTY(bool empty READ empty NOTIFY rowsChanged)
    Q_PROPERTY(bool noMatches READ noMatches NOTIFY rowsChanged)
    Q_PROPERTY(bool loaded READ loaded NOTIFY statusChanged)
    Q_PROPERTY(bool failed READ failed NOTIFY statusChanged)

public:
    using Clock = std::function<QDateTime()>;

    // The IANA zone of every day window (never a fixed offset).
    static QByteArray zoneName() { return "America/Sao_Paulo"; }
    // ISO instants of the first and last millisecond of `day` in Sao Paulo.
    static QPair<QString, QString> dayWindow(const QDate &day);
    // The civil day in Sao Paulo that `instant` falls in.
    static QDate dayOf(const QDateTime &instant);
    // An instant as a card says it, in Sao Paulo: {distance (days from today, negative in the past), date
    // "yyyy-MM-dd", thisYear, time "HH:mm" or "" at local midnight}. Empty for an instant that is not one.
    static QVariantMap momentOf(const QString &iso, const QDateTime &now);
    // startedAt <= now < estimatedFinishAt (a block with no end is never current).
    static bool isCurrent(const QString &startedAt, const QString &estimatedFinishAt, const QDateTime &now);

    // `session` is optional: with one, the agenda starts when the user signs in
    // and empties when they sign out; without, call start().
    Agenda(ApiClient *api, Workspace *workspace, Session *session = nullptr, QObject *parent = nullptr);

    QVariantList rows() const { return m_rows; }
    bool empty() const { return m_loaded && m_blocks.isEmpty(); }
    bool noMatches() const { return m_loaded && !m_blocks.isEmpty() && m_rows.isEmpty(); }
    bool loaded() const { return m_loaded; }
    bool failed() const { return m_failed; }

    void setClock(Clock clock) { m_clock = std::move(clock); }
    void setPollMs(int ms) { m_pollMs = ms; }

    Q_INVOKABLE void start();
    Q_INVOKABLE void stop();
    // Ask now (one question at a time; one that arrives meanwhile is asked
    // again right after).
    Q_INVOKABLE void refresh();
    // What the minute timer does: a new day asks again, the same day only moves
    // the current mark (no request).
    void tick();
    // Open the conversation behind a block (see the class comment).
    Q_INVOKABLE void open(const QString &id);

signals:
    void rowsChanged();
    void statusChanged();

private:
    QDateTime now() const { return m_clock ? m_clock() : QDateTime::currentDateTimeUtc(); }
    void rebuild();
    void answered(const ApiReply<QList<TaskItem>> &reply, quint64 generation);

    ApiClient *m_api;
    Workspace *m_workspace;
    Clock m_clock;
    int m_pollMs = 60000;
    QTimer m_timer;
    QList<TaskItem> m_blocks;
    QVariantList m_rows;
    QDate m_day; // the day of the last request
    bool m_running = false;
    bool m_inFlight = false;
    bool m_again = false;
    bool m_loaded = false;
    bool m_failed = false;
    quint64 m_generation = 0;
};

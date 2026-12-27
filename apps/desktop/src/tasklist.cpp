#include "tasklist.h"

#include <QHash>
#include <QPointer>
#include <algorithm>

#include "agenda.h"

namespace {

bool isOpenStatus(const QString &status) {
    return status == "todo" || status == "reserved";
}

bool isClosedStatus(const QString &status) {
    return status == "done" || status == "cancel";
}

// The instant that places a task in time: its start or, for a long one, its deadline.
QString instantOf(const TaskItem &task) {
    return task.longRunning ? task.estimatedFinishAt : task.startedAt;
}

// What a task says of its date, on its card or on its line under another.
void insertWhen(QVariantMap &row, const TaskItem &task, const QDateTime &now) {
    const QVariantMap when = Agenda::momentOf(instantOf(task), now);
    row.insert("when", when);
    row.insert("deadline", task.longRunning);
    // Only an open task is late: a reserved one was left for later.
    row.insert("late", task.status == "todo" && when.value("distance").toInt() < 0);
}

QVariantMap ruleOf(const TaskRecurrence &recurrence) {
    if (!recurrence.follows())
        return {};
    return {{"frequency", recurrence.frequency}, {"interval", recurrence.interval},
            {"byWeekday", recurrence.byWeekday}, {"byMonthDay", recurrence.byMonthDay},
            {"byMonth", recurrence.byMonth},     {"time", recurrence.timeOfDay}};
}

using Children = QHash<QString, QList<TaskItem>>;

// Which tasks go under another one: the ones whose parent is in the list, and only when going up the parents ends
// (a cycle from the network hides nobody). The others are `roots`.
Children nest(const QList<TaskItem> &tasks, QList<TaskItem> *roots) {
    QHash<QString, QString> parentOf;
    for (const TaskItem &task : tasks)
        parentOf.insert(task.id, task.parentTaskId);
    const auto reachesRoot = [&parentOf](const QString &id) {
        QSet<QString> seen{id};
        for (QString parent = parentOf.value(id); !parent.isEmpty() && parentOf.contains(parent); parent = parentOf.value(parent)) {
            if (seen.contains(parent))
                return false;
            seen << parent;
        }
        return true;
    };
    Children children;
    for (const TaskItem &task : tasks) {
        if (!task.parentTaskId.isEmpty() && parentOf.contains(task.parentTaskId) && reachesRoot(task.id))
            children[task.parentTaskId] << task;
        else
            *roots << task;
    }
    return children;
}

// The lines under a card: the subtasks of `id`, each followed by its own.
void appendSubtasks(QVariantList &lines, const Children &children, const QString &id, int depth, const QDateTime &now) {
    for (const TaskItem &task : children.value(id)) {
        QVariantMap line{{"id", task.id}, {"title", task.name}, {"depth", depth},
                         {"closed", isClosedStatus(task.status)}};
        insertWhen(line, task, now);
        lines << line;
        appendSubtasks(lines, children, task.id, depth + 1, now);
    }
}

template <typename T>
bool assign(T &field, const T &value) {
    if (field == value)
        return false;
    field = value;
    return true;
}

} // namespace

QList<TaskItem> TaskList::oneRowPerSeries(const QList<TaskItem> &tasks) {
    QHash<QString, const TaskItem *> chosen; // by series
    for (const TaskItem &task : tasks) {
        if (!task.recurrence.follows())
            continue;
        const TaskItem *&current = chosen[task.recurrence.id];
        const bool open = isOpenStatus(task.status);
        if (!current || (open != isOpenStatus(current->status) ? open : task.recurrence.occurrenceOn < current->recurrence.occurrenceOn))
            current = &task;
    }
    QList<TaskItem> rows;
    for (const TaskItem &task : tasks)
        if (!task.recurrence.follows() || chosen.value(task.recurrence.id) == &task)
            rows << task;
    return rows;
}

TaskList::TaskList(ApiClient *api, Workspace *workspace, Session *session, QObject *parent)
    : QObject(parent), m_api(api), m_workspace(workspace) {
    connect(&m_timer, &QTimer::timeout, this, [this] {
        if (inFront())
            refresh();
    });
    connect(workspace, &Workspace::sidebarSearchChanged, this, &TaskList::rebuild);
    connect(workspace, &Workspace::openDrawersChanged, this, &TaskList::openChanged);
    connect(workspace, &Workspace::tasksChanged, this, &TaskList::refresh);
    connect(workspace, &Workspace::windowActiveChanged, this, [this] {
        if (!m_running)
            return;
        if (!m_workspace->windowActive()) {
            m_timer.stop();
            return;
        }
        if (m_pollMs > 0)
            m_timer.start(m_pollMs);
        if (inFront())
            refresh();
    });
    connect(workspace, &Workspace::sidebarModeChanged, this, [this] {
        if (inFront())
            refresh();
    });
    if (session) {
        auto follow = [this, session] {
            if (session->state() == "signedIn")
                start();
            else
                stop();
        };
        connect(session, &Session::stateChanged, this, follow);
        if (session->state() == "signedIn")
            start();
    }
}

QString TaskList::query() const {
    return m_workspace->sidebarSearch().trimmed().toLower();
}

bool TaskList::drawerOpen(const QString &name, const QVariantList &rows) const {
    return searching() ? !rows.isEmpty() : m_workspace->drawerOpen(name);
}

bool TaskList::noMatches() const {
    return m_loaded && !m_tasks.isEmpty() && searching() && m_openRows.isEmpty() && m_reservedRows.isEmpty()
           && m_doneRows.isEmpty() && m_cancelledRows.isEmpty();
}

void TaskList::start() {
    m_running = true;
    if (m_pollMs > 0 && m_workspace->windowActive())
        m_timer.start(m_pollMs);
    refresh();
}

void TaskList::stop() {
    m_running = false;
    m_inFlight = false;
    m_again = false;
    ++m_generation; // an answer still on its way is for somebody else
    m_timer.stop();
    m_tasks.clear();
    m_foldedSubtasks.clear();
    m_loaded = false;
    m_failed = false;
    rebuild();
    emit statusChanged();
}

void TaskList::refresh() {
    if (!m_running)
        return;
    if (m_inFlight) {
        m_again = true;
        return;
    }
    m_inFlight = true;
    const quint64 generation = m_generation;
    QPointer<TaskList> self(this);
    m_api->trackedTasks([self, generation](const ApiReply<QList<TaskItem>> &reply) {
        if (self)
            self->answered(reply, generation);
    });
}

void TaskList::answered(const ApiReply<QList<TaskItem>> &reply, quint64 generation) {
    if (generation != m_generation)
        return;
    m_inFlight = false;
    const bool wasFailed = m_failed, wasLoaded = m_loaded;
    if (reply.ok()) {
        m_tasks = oneRowPerSeries(reply.value);
        m_tasks.removeIf([](const TaskItem &task) { return task.status.isEmpty(); });
        m_failed = false;
        m_loaded = true;
        rebuild();
    } else {
        m_failed = true; // the rows stay as they were
    }
    if (wasFailed != m_failed || wasLoaded != m_loaded)
        emit statusChanged();
    if (m_again) {
        m_again = false;
        refresh();
    }
}

void TaskList::toggleSubtasks(const QString &id) {
    if (!m_foldedSubtasks.remove(id))
        m_foldedSubtasks << id;
    rebuild();
}

void TaskList::rebuild() {
    const QString needle = query();
    const QDateTime instant = now();
    QList<TaskItem> matching;
    for (const TaskItem &task : std::as_const(m_tasks))
        if (needle.isEmpty() || task.name.toLower().contains(needle) || task.projectName.toLower().contains(needle)
            || std::any_of(task.tags.cbegin(), task.tags.cend(), [&needle](const QString &tag) { return tag.toLower().contains(needle); }))
            matching << task;
    // A subtask that matches while its task does not is a row of its own.
    QList<TaskItem> roots;
    const Children children = nest(matching, &roots);

    QList<TaskItem> open, reserved, done, cancelled;
    for (const TaskItem &task : std::as_const(roots))
        (task.status == "reserved" ? reserved : task.status == "done" ? done : task.status == "cancel" ? cancelled : open) << task;
    // Open by date, with the ones without a date at the end; the drawers by the last change, newest first. The
    // instants are all in the server's own format, so their text orders them.
    std::stable_sort(open.begin(), open.end(), [](const TaskItem &a, const TaskItem &b) {
        const QString left = instantOf(a), right = instantOf(b);
        return left.isEmpty() || right.isEmpty() ? !left.isEmpty() && right.isEmpty() : left < right;
    });
    for (QList<TaskItem> *drawer : {&reserved, &done, &cancelled})
        std::stable_sort(drawer->begin(), drawer->end(), [](const TaskItem &a, const TaskItem &b) { return a.updatedAt > b.updatedAt; });

    const auto rowsOf = [this, &children, &instant](const QList<TaskItem> &tasks) {
        QVariantList rows;
        for (const TaskItem &task : tasks) {
            QVariantList subtasks;
            appendSubtasks(subtasks, children, task.id, 0, instant);
            // The fraction is of the task's own subtasks; the ones of a subtask are not counted.
            const QList<TaskItem> own = children.value(task.id);
            const auto done = std::count_if(own.cbegin(), own.cend(), [](const TaskItem &subtask) { return subtask.status == "done"; });
            QVariantMap row{{"id", task.id},
                            {"title", task.name},
                            {"kind", task.kind},
                            {"priority", task.priority},
                            {"tags", task.tags},
                            {"projectName", task.projectName},
                            {"personal", task.personal},
                            {"projectGlyph", task.projectGlyph},
                            {"projectHue", task.projectHue},
                            {"rule", ruleOf(task.recurrence)},
                            {"subtasks", subtasks},
                            {"subtasksDone", int(done)},
                            {"subtasksTotal", int(own.size())},
                            {"subtasksOpen", !m_foldedSubtasks.contains(task.id)}};
            insertWhen(row, task, instant);
            rows << row;
        }
        return rows;
    };

    const bool wasSearching = m_lastSearching;
    const bool rowsDiffer = assign(m_openRows, rowsOf(open)) | assign(m_reservedRows, rowsOf(reserved))
                            | assign(m_doneRows, rowsOf(done)) | assign(m_cancelledRows, rowsOf(cancelled));
    m_lastSearching = searching();
    if (rowsDiffer)
        emit rowsChanged();
    if (rowsDiffer || wasSearching != m_lastSearching)
        emit openChanged();
}

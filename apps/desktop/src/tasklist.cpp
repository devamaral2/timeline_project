#include "tasklist.h"

#include <QPointer>

#include "drawers.h"

namespace {

QVariantMap listRow(const TaskItem &task) {
    QString glyph = "reviewed";
    if (task.situation == "bookmarked")
        glyph = "bookmarked";
    else if (task.situation == "to_review" || Drawers::isOpenAgentStatus(task.status))
        glyph = "review"; // waiting for you
    const QString route = task.hermes ? "hermes" : !task.modelProvider.isEmpty() ? "provider" : "assistant";
    return {{"id", task.id},
            {"title", task.name},
            {"glyph", glyph},
            {"projectName", task.projectName},
            {"personal", task.personal},
            {"routeKind", route},
            {"provider", task.modelProvider}};
}

QVariantMap runRow(const TaskItem &task) {
    return {{"id", task.id},
            {"title", task.name},
            {"projectName", task.projectName},
            {"personal", task.personal},
            {"kind", task.kind},
            {"openable", task.kind == "chat"}};
}

template <typename T>
bool assign(T &field, const T &value) {
    if (field == value)
        return false;
    field = value;
    return true;
}

} // namespace

int TaskList::pollIntervalMs(bool anythingOpen, bool windowActive, const Polling &polling) {
    if (!windowActive)
        return 0;
    return anythingOpen ? polling.activeMs : polling.idleMs;
}

TaskList::TaskList(ApiClient *api, Workspace *workspace, Session *session, QObject *parent)
    : QObject(parent), m_api(api), m_workspace(workspace) {
    m_timer.setSingleShot(true);
    connect(&m_timer, &QTimer::timeout, this, &TaskList::refresh);
    // Typing, opening a drawer and expanding the execution drawer all change
    // what is shown, not what was fetched.
    connect(workspace, &Workspace::sidebarSearchChanged, this, &TaskList::rebuild);
    connect(workspace, &Workspace::drawerLaterOpenChanged, this, &TaskList::openChanged);
    connect(workspace, &Workspace::drawerDoneOpenChanged, this, &TaskList::openChanged);
    connect(workspace, &Workspace::execDrawerExpandedChanged, this, &TaskList::runsChanged);
    connect(workspace, &Workspace::tasksChanged, this, &TaskList::refresh);
    connect(workspace, &Workspace::windowActiveChanged, this, &TaskList::followWindow);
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

bool TaskList::laterOpen() const {
    return searching() ? !m_laterRows.isEmpty() : m_workspace->drawerLaterOpen();
}

bool TaskList::doneOpen() const {
    return searching() ? !m_doneRows.isEmpty() : m_workspace->drawerDoneOpen();
}

QVariantList TaskList::visibleRunRows() const {
    return m_runRows.mid(0, Drawers::shownRowCount(m_workspace->execDrawerExpanded(), runCount()));
}

int TaskList::runExtra() const {
    return runCount() - Drawers::shownRowCount(m_workspace->execDrawerExpanded(), runCount());
}

void TaskList::start() {
    m_running = true;
    refresh();
}

void TaskList::stop() {
    m_running = false;
    m_inFlight = false;
    m_again = false;
    ++m_generation; // an answer still on its way is for somebody else
    m_timer.stop();
    m_tasks.clear();
    m_loaded = false;
    m_failed = false;
    m_anythingOpen = false;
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
    m_timer.stop();
    const quint64 generation = m_generation;
    QPointer<TaskList> self(this);
    m_api->tasksTracked("agent", [self, generation](const ApiReply<QList<TaskItem>> &reply) {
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
        m_tasks = reply.value;
        m_failed = false;
        m_loaded = true;
        m_anythingOpen = false;
        for (const TaskItem &task : m_tasks)
            if (task.kind != "cron" && Drawers::isOpenAgentStatus(task.status))
                m_anythingOpen = true;
        rebuild();
    } else {
        m_failed = true; // the rows stay as they were
    }
    if (wasFailed != m_failed || wasLoaded != m_loaded)
        emit statusChanged();
    if (m_again) {
        m_again = false;
        refresh();
    } else {
        schedule();
    }
}

void TaskList::schedule() {
    m_timer.stop();
    if (!m_running)
        return;
    const int interval = pollIntervalMs(m_anythingOpen, m_workspace->windowActive(), m_polling);
    if (interval > 0)
        m_timer.start(interval);
}

void TaskList::followWindow() {
    if (!m_workspace->windowActive())
        m_timer.stop();
    else
        refresh();
}

void TaskList::rebuild() {
    const QString needle = query();
    QVariantList now, later, done;
    int chats = 0;
    for (const TaskItem &task : m_tasks) {
        if (task.kind != "chat")
            continue;
        const Drawers::Drawer drawer = Drawers::drawerOf(task);
        if (drawer != Drawers::Drawer::Now && drawer != Drawers::Drawer::Later && drawer != Drawers::Drawer::Ended)
            continue;
        ++chats;
        if (!needle.isEmpty() && !task.name.toLower().contains(needle) && !task.projectName.toLower().contains(needle))
            continue;
        (drawer == Drawers::Drawer::Now ? now : drawer == Drawers::Drawer::Later ? later : done) << listRow(task);
    }
    QVariantList runs;
    for (const TaskItem &task : Drawers::executionRunsOf(m_tasks))
        runs << runRow(task);

    const bool wasSearching = m_lastSearching;
    const bool rowsDiffer = assign(m_nowRows, now) | assign(m_laterRows, later) | assign(m_doneRows, done)
                            | assign(m_chatCount, chats);
    const bool runsDiffer = assign(m_runRows, runs);
    m_lastSearching = searching();
    if (rowsDiffer)
        emit rowsChanged();
    if (rowsDiffer || wasSearching != m_lastSearching)
        emit openChanged();
    if (runsDiffer)
        emit runsChanged();
}

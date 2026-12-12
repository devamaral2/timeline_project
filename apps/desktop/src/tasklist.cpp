#include "tasklist.h"

#include <QDateTime>
#include <QPointer>

#include "drawers.h"

namespace {

// What the card draws left of the title: the Situation's glyph once the task
// finished well and has one, otherwise the glyph of the status itself (the
// status name, which SituationGlyph also knows how to draw).
QString glyphOf(const TaskItem &task) {
    if (task.status == "completed") {
        if (task.situation == "bookmarked")
            return "bookmarked";
        if (task.situation == "to_review")
            return "review";
        if (task.situation == "reviewed")
            return "reviewed";
    }
    return task.status;
}

QVariantMap listRow(const TaskItem &task) {
    const bool chat = task.kind == "chat";
    const QString route = !chat ? "type"
                          : task.local ? "local"
                          : task.hermes ? "hermes"
                          : !task.modelProvider.isEmpty() ? "provider"
                                                          : "assistant";
    return {{"id", task.id},
            {"title", task.name},
            {"glyph", glyphOf(task)},
            {"status", task.status},
            {"kind", task.kind},
            {"openable", chat},
            {"projectName", task.projectName},
            {"personal", task.personal},
            {"projectGlyph", task.projectGlyph},
            {"projectHue", task.projectHue},
            {"routeKind", route},
            {"provider", task.modelProvider}};
}

QVariantMap runRow(const TaskItem &task) {
    return {{"id", task.id},
            {"title", task.name},
            {"projectName", task.projectName},
            {"personal", task.personal},
            {"projectGlyph", task.projectGlyph},
            {"projectHue", task.projectHue},
            {"kind", task.kind},
            {"status", task.status},
            {"glyph", task.status},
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
    connect(workspace, &Workspace::drawerContinuousOpenChanged, this, &TaskList::openChanged);
    connect(workspace, &Workspace::drawerLaterOpenChanged, this, &TaskList::openChanged);
    connect(workspace, &Workspace::drawerDoneOpenChanged, this, &TaskList::openChanged);
    connect(workspace, &Workspace::execDrawerExpandedChanged, this, &TaskList::runsChanged);
    connect(workspace, &Workspace::tasksChanged, this, &TaskList::refresh);
    connect(workspace, &Workspace::windowActiveChanged, this, &TaskList::followWindow);
    connect(workspace, &Workspace::chatRunStarted, this, &TaskList::pendingStarted);
    connect(workspace, &Workspace::chatRunIdentified, this, &TaskList::pendingIdentified);
    connect(workspace, &Workspace::chatRunFailed, this, &TaskList::pendingFailed);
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

bool TaskList::continuousOpen() const {
    return searching() ? !m_continuousRows.isEmpty() : m_workspace->drawerContinuousOpen();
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
    m_others.clear();
    m_pending.clear();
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
    auto round = std::make_shared<Round>();
    auto settle = [self, generation, round] {
        if (self && round->requests && round->others)
            self->answered(*round, generation);
    };
    m_api->listRequests(kRequestListLimit, [round, settle](const ApiReply<QList<RequestDto>> &reply) {
        round->requests = reply;
        settle();
    });
    m_api->tasksTracked("agent", [round, settle](const ApiReply<QList<TaskItem>> &reply) {
        round->others = reply;
        settle();
    });
}

void TaskList::answered(const Round &round, quint64 generation) {
    if (generation != m_generation)
        return;
    m_inFlight = false;
    const bool wasFailed = m_failed, wasLoaded = m_loaded;
    if (round.requests->ok()) {
        if (round.others->ok()) {
            // Requests are listed by the request list, whatever store holds them: the task list only adds what is not one.
            m_others.clear();
            for (const TaskItem &task : round.others->value)
                if (task.kind == "cron" || task.kind == "deploy")
                    m_others << task;
        }
        m_tasks.clear();
        for (const RequestDto &request : round.requests->value)
            m_tasks << TaskItem::fromRequest(request);
        m_tasks << m_others;
        m_failed = false;
        m_loaded = true;
        m_anythingOpen = false;
        QVariantMap names;
        for (const TaskItem &task : m_tasks) {
            names.insert(task.id, task.name);
            if (task.kind != "cron" && Drawers::isOpenAgentStatus(task.status))
                m_anythingOpen = true;
        }
        emit m_workspace->taskNamesRead(names);
        // The server has the chats the user started (in any drawer): the card is the server's now.
        // One it never lists (it is not a task of the agent's list after all) is given up after a while.
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        for (int i = int(m_pending.size()) - 1; i >= 0; --i) {
            const Pending &pending = m_pending[i];
            if (isListed(pending) || (pending.identifiedAt > 0 && now - pending.identifiedAt > kPendingGiveUpMs))
                m_pending.removeAt(i);
        }
        m_anythingOpen = m_anythingOpen || !m_pending.isEmpty();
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

// Whether the server already lists the task of a card started here.
bool TaskList::isListed(const Pending &pending) const {
    return !pending.id.isEmpty()
           && std::any_of(m_tasks.cbegin(), m_tasks.cend(), [&pending](const TaskItem &task) { return task.id == pending.id; });
}

void TaskList::rebuild() {
    const QString needle = query();
    QVariantList now, continuous, later, done;
    int listed = 0;
    for (const TaskItem &task : m_tasks) {
        // Every task of the agent but the steps; a task in progress is in the execution drawer instead.
        if (task.actor != "agent" || task.kind == "step")
            continue;
        const Drawers::Drawer drawer = Drawers::drawerOf(task);
        if (drawer == Drawers::Drawer::None || drawer == Drawers::Drawer::Execution)
            continue;
        ++listed;
        if (!needle.isEmpty() && !task.name.toLower().contains(needle) && !task.projectName.toLower().contains(needle))
            continue;
        (drawer == Drawers::Drawer::Now          ? now
         : drawer == Drawers::Drawer::Continuous ? continuous
         : drawer == Drawers::Drawer::Later      ? later
                                                 : done)
            << listRow(task);
    }
    QVariantList runs;
    // The chats just started come first, "preparing", until the server lists them.
    for (const Pending &pending : std::as_const(m_pending)) {
        if (!isListed(pending))
            runs << QVariantMap{{"id", pending.id.isEmpty() ? pending.key : pending.id},
                                {"title", pending.title},
                                {"projectName", pending.project.name},
                                {"personal", pending.project.personal},
                                {"projectGlyph", pending.project.glyph},
                                {"projectHue", pending.project.hue},
                                {"kind", "chat"},
                                {"status", "preparing"},
                                {"glyph", "preparing"},
                                {"openable", !pending.id.isEmpty()}};
    }
    for (const TaskItem &task : Drawers::executionRunsOf(m_tasks))
        runs << runRow(task);

    const bool wasSearching = m_lastSearching;
    const bool rowsDiffer = assign(m_nowRows, now) | assign(m_continuousRows, continuous) | assign(m_laterRows, later) | assign(m_doneRows, done)
                            | assign(m_listedCount, listed);
    const bool runsDiffer = assign(m_runRows, runs);
    m_lastSearching = searching();
    if (rowsDiffer)
        emit rowsChanged();
    if (rowsDiffer || wasSearching != m_lastSearching)
        emit openChanged();
    if (runsDiffer)
        emit runsChanged();
}

void TaskList::pendingStarted(const QString &key, const QString &title, const Project &project) {
    if (!m_running)
        return;
    for (int i = int(m_pending.size()) - 1; i >= 0; --i)
        if (m_pending[i].key == key)
            m_pending.removeAt(i); // the same message sent again
    m_pending << Pending{key, {}, title, project, 0};
    m_anythingOpen = true;
    rebuild();
    schedule();
}

void TaskList::pendingIdentified(const QString &key, const QString &id) {
    for (Pending &pending : m_pending)
        if (pending.key == key) {
            pending.id = id;
            pending.identifiedAt = QDateTime::currentMSecsSinceEpoch();
        }
    rebuild();
}

void TaskList::pendingFailed(const QString &key) {
    for (int i = int(m_pending.size()) - 1; i >= 0; --i)
        if (m_pending[i].key == key)
            m_pending.removeAt(i);
    rebuild();
}

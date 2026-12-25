#include "threadlist.h"

#include <QDateTime>
#include <QPointer>
#include <algorithm>

#include "agenda.h"
#include "drawers.h"

namespace {

constexpr int kChangeFailedMs = 8000;

template <typename T>
bool assign(T &field, const T &value) {
    if (field == value)
        return false;
    field = value;
    return true;
}

} // namespace

int ThreadList::pollIntervalMs(bool anythingRunning, bool windowActive, const Polling &polling) {
    if (!windowActive)
        return 0;
    return anythingRunning ? polling.activeMs : polling.idleMs;
}

QStringList ThreadList::choices() {
    return {"awaiting_review", "reserved", "finished"};
}

ThreadList::ThreadList(ApiClient *api, Workspace *workspace, Session *session, QObject *parent)
    : QObject(parent), m_api(api), m_workspace(workspace) {
    m_timer.setSingleShot(true);
    connect(&m_timer, &QTimer::timeout, this, &ThreadList::refresh);
    m_failureTimer.setSingleShot(true);
    m_failureTimer.setInterval(kChangeFailedMs);
    connect(&m_failureTimer, &QTimer::timeout, this, [this] { setChangeFailed(false); });
    // Typing, opening a drawer and expanding the execution drawer all change
    // what is shown, not what was fetched.
    connect(workspace, &Workspace::sidebarSearchChanged, this, &ThreadList::rebuild);
    connect(workspace, &Workspace::openDrawersChanged, this, &ThreadList::openChanged);
    connect(workspace, &Workspace::execDrawerExpandedChanged, this, &ThreadList::runsChanged);
    connect(workspace, &Workspace::tasksChanged, this, [this] {
        m_missingProjects.clear();
        refresh();
    });
    connect(workspace, &Workspace::windowActiveChanged, this, &ThreadList::followWindow);
    connect(workspace, &Workspace::chatRunStarted, this, &ThreadList::pendingStarted);
    connect(workspace, &Workspace::chatRunIdentified, this, &ThreadList::pendingIdentified);
    connect(workspace, &Workspace::chatRunFailed, this, &ThreadList::pendingFailed);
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

QString ThreadList::query() const {
    return m_workspace->sidebarSearch().trimmed().toLower();
}

bool ThreadList::drawerOpen(const QString &name, const QVariantList &rows) const {
    return searching() ? !rows.isEmpty() : m_workspace->drawerOpen(name);
}

bool ThreadList::noMatches() const {
    return m_loaded && m_listedCount > 0 && searching() && m_reviewRows.isEmpty() && m_reservedRows.isEmpty()
           && m_routineRows.isEmpty() && m_finishedRows.isEmpty();
}

QVariantList ThreadList::visibleRunRows() const {
    return m_runRows.mid(0, Drawers::shownRowCount(m_workspace->execDrawerExpanded(), runCount()));
}

int ThreadList::runExtra() const {
    return runCount() - Drawers::shownRowCount(m_workspace->execDrawerExpanded(), runCount());
}

void ThreadList::start() {
    m_running = true;
    askProjects();
    refresh();
}

void ThreadList::stop() {
    m_running = false;
    m_inFlight = false;
    m_projectsInFlight = false;
    m_again = false;
    ++m_generation; // an answer still on its way is for somebody else
    m_timer.stop();
    m_threads.clear();
    m_projects.clear();
    m_missingProjects.clear();
    m_pending.clear();
    m_changes.clear();
    m_loaded = false;
    m_failed = false;
    m_anythingRunning = false;
    setChangeFailed(false);
    rebuild();
    emit statusChanged();
}

void ThreadList::refresh() {
    if (!m_running)
        return;
    if (m_inFlight) {
        m_again = true;
        return;
    }
    m_inFlight = true;
    m_timer.stop();
    const quint64 generation = m_generation, question = ++m_question;
    QPointer<ThreadList> self(this);
    m_api->listThreads([self, generation, question](const ApiReply<QList<ThreadItem>> &reply) {
        if (self)
            self->answered(reply, generation, question);
    });
}

void ThreadList::answered(const ApiReply<QList<ThreadItem>> &reply, quint64 generation, quint64 question) {
    if (generation != m_generation)
        return;
    m_inFlight = false;
    const bool wasFailed = m_failed, wasLoaded = m_loaded;
    if (reply.ok()) {
        m_threads = reply.value;
        // What the server took before this question is in its answer; what it did not yet stays on top.
        for (auto change = m_changes.begin(); change != m_changes.end();)
            change = change->savedAt > 0 && change->savedAt < question ? m_changes.erase(change) : ++change;
        m_failed = false;
        m_loaded = true;
        m_anythingRunning = false;
        bool unknownProject = false;
        QVariantMap names;
        for (ThreadItem &thread : m_threads) {
            if (m_changes.contains(thread.id)) {
                Change &change = m_changes[thread.id];
                change.server = thread.situation;
                thread.situation = change.situation;
            }
            if (!thread.title.isEmpty())
                names.insert(thread.id, thread.title);
            if (Drawers::isInProgressAgentStatus(thread.status))
                m_anythingRunning = true;
            if (!m_projects.contains(thread.projectId) && !m_missingProjects.contains(thread.projectId))
                unknownProject = true;
        }
        if (unknownProject)
            askProjects();
        emit m_workspace->threadNamesRead(names);
        // The server has the chats the user started (in any drawer): the card is the server's now.
        // One it never lists is given up after a while.
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        for (int i = int(m_pending.size()) - 1; i >= 0; --i) {
            const Pending &pending = m_pending[i];
            if (isListed(pending) || (pending.identifiedAt > 0 && now - pending.identifiedAt > kPendingGiveUpMs))
                m_pending.removeAt(i);
        }
        m_anythingRunning = m_anythingRunning || !m_pending.isEmpty();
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

void ThreadList::askProjects() {
    if (!m_running || m_projectsInFlight)
        return;
    m_projectsInFlight = true;
    const quint64 generation = m_generation;
    QPointer<ThreadList> self(this);
    m_api->listProjects([self, generation](const ApiReply<QList<Project>> &reply) {
        if (!self || generation != self->m_generation)
            return;
        self->m_projectsInFlight = false;
        if (!reply.ok())
            return; // the next list with a project it does not know asks again
        self->m_projects.clear();
        for (const Project &project : reply.value)
            self->m_projects.insert(project.id, project);
        for (const ThreadItem &thread : std::as_const(self->m_threads))
            if (!self->m_projects.contains(thread.projectId))
                self->m_missingProjects << thread.projectId;
        self->rebuild();
    });
}

void ThreadList::schedule() {
    m_timer.stop();
    if (!m_running)
        return;
    const int interval = pollIntervalMs(m_anythingRunning, m_workspace->windowActive(), m_polling);
    if (interval > 0)
        m_timer.start(interval);
}

void ThreadList::followWindow() {
    if (!m_workspace->windowActive()) {
        m_timer.stop();
        return;
    }
    askProjects(); // a mark or a name changed elsewhere meanwhile
    refresh();
}

// Whether the server already lists the thread of a card started here.
bool ThreadList::isListed(const Pending &pending) const {
    return !pending.id.isEmpty()
           && std::any_of(m_threads.cbegin(), m_threads.cend(), [&pending](const ThreadItem &thread) { return thread.id == pending.id; });
}

QVariantMap ThreadList::rowOf(const ThreadItem &thread) const {
    const Project project = m_projects.value(thread.projectId);
    return {{"id", thread.id},
            {"title", thread.title},
            {"kind", thread.kind},
            {"status", thread.status},
            {"openable", thread.isConversation()},
            {"projectName", project.name},
            {"personal", project.personal},
            {"projectGlyph", project.glyph},
            {"projectHue", project.hue}};
}

void ThreadList::rebuild() {
    const QString needle = query();
    const QDateTime instant = now();
    QVariantList review, reserved, routines, finished;
    int listed = 0;
    for (const ThreadItem &thread : std::as_const(m_threads)) {
        const Drawers::Drawer drawer = Drawers::drawerOf(thread);
        if (drawer == Drawers::Drawer::Execution)
            continue; // in progress: it is in the execution drawer instead
        ++listed;
        QVariantMap row = rowOf(thread);
        if (!needle.isEmpty() && !thread.title.toLower().contains(needle)
            && !row.value("projectName").toString().toLower().contains(needle))
            continue;
        row.insert("situation", thread.situation);
        row.insert("scheduled", thread.scheduled);
        row.insert("awaitingActivation", thread.awaitingActivation);
        row.insert("program", thread.localProgram);
        row.insert("when", Agenda::momentOf(thread.updatedAt, instant));
        (drawer == Drawers::Drawer::Reserved   ? reserved
         : drawer == Drawers::Drawer::Routines ? routines
         : drawer == Drawers::Drawer::Finished ? finished
                                               : review)
            << row;
    }
    QVariantList runs;
    // The chats just started come first, "preparing", until the server lists them.
    for (const Pending &pending : std::as_const(m_pending)) {
        if (!isListed(pending))
            runs << QVariantMap{{"id", pending.id.isEmpty() ? pending.key : pending.id},
                                {"title", pending.title},
                                {"kind", "chat"},
                                {"status", "preparing"},
                                {"openable", !pending.id.isEmpty()},
                                {"projectName", pending.project.name},
                                {"personal", pending.project.personal},
                                {"projectGlyph", pending.project.glyph},
                                {"projectHue", pending.project.hue}};
    }
    for (const ThreadItem &thread : Drawers::executionRunsOf(m_threads))
        runs << rowOf(thread);

    const bool wasSearching = m_lastSearching;
    const bool rowsDiffer = assign(m_reviewRows, review) | assign(m_reservedRows, reserved) | assign(m_routineRows, routines)
                            | assign(m_finishedRows, finished) | assign(m_listedCount, listed);
    const bool runsDiffer = assign(m_runRows, runs);
    m_lastSearching = searching();
    if (rowsDiffer)
        emit rowsChanged();
    if (rowsDiffer || wasSearching != m_lastSearching)
        emit openChanged();
    if (runsDiffer)
        emit runsChanged();
}

// ---- The situation, by the person ----

QString ThreadList::changeableSituation(const QString &id) const {
    for (const ThreadItem &thread : m_threads)
        if (thread.id == id && !thread.scheduled && Drawers::drawerOf(thread) != Drawers::Drawer::Execution)
            return thread.situation;
    return {};
}

void ThreadList::setSituation(const QString &id, const QString &situation) {
    const QString current = changeableSituation(id);
    if (current.isEmpty() || current == situation || !choices().contains(situation))
        return;
    setChangeFailed(false);
    if (!m_changes.contains(id))
        m_changes[id].server = current;
    m_changes[id].situation = situation;
    put(id, situation);
    if (m_changes[id].sent.isEmpty())
        sendChange(id); // else the answer of the one that is out sends this one
}

void ThreadList::put(const QString &id, const QString &situation) {
    for (ThreadItem &thread : m_threads)
        if (thread.id == id)
            thread.situation = situation;
    rebuild();
}

void ThreadList::sendChange(const QString &id) {
    Change &change = m_changes[id];
    change.sent = change.situation;
    change.savedAt = 0;
    const quint64 generation = m_generation;
    QPointer<ThreadList> self(this);
    m_api->setThreadSituation(id, change.sent, [self, id, generation](const ApiReply<Unit> &reply) {
        if (self)
            self->changeAnswered(id, reply.ok(), generation);
    });
}

void ThreadList::changeAnswered(const QString &id, bool ok, quint64 generation) {
    if (generation != m_generation || !m_changes.contains(id))
        return;
    Change &change = m_changes[id];
    const bool changedAgain = change.situation != change.sent;
    if (ok)
        change.server = change.sent;
    change.sent.clear();
    if (changedAgain) {
        sendChange(id); // the person chose again meanwhile: only the last one counts
        return;
    }
    if (ok) {
        change.savedAt = m_question;
    } else {
        put(id, m_changes.take(id).server);
        setChangeFailed(true);
    }
    refresh();
}

void ThreadList::setChangeFailed(bool value) {
    if (value)
        m_failureTimer.start();
    else
        m_failureTimer.stop();
    if (assign(m_changeFailed, value))
        emit changeFailedChanged();
}

// ---- A chat just started ----

void ThreadList::pendingStarted(const QString &key, const QString &title, const Project &project) {
    if (!m_running)
        return;
    for (int i = int(m_pending.size()) - 1; i >= 0; --i)
        if (m_pending[i].key == key)
            m_pending.removeAt(i); // the same message sent again
    m_pending << Pending{key, {}, title, project, 0};
    m_anythingRunning = true;
    rebuild();
    schedule();
}

void ThreadList::pendingIdentified(const QString &key, const QString &id) {
    for (Pending &pending : m_pending)
        if (pending.key == key) {
            pending.id = id;
            pending.identifiedAt = QDateTime::currentMSecsSinceEpoch();
        }
    rebuild();
}

void ThreadList::pendingFailed(const QString &key) {
    for (int i = int(m_pending.size()) - 1; i >= 0; --i)
        if (m_pending[i].key == key)
            m_pending.removeAt(i);
    rebuild();
}

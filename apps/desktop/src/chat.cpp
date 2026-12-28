#include "chat.h"

#include <QClipboard>
#include <QDateTime>
#include <QFile>
#include <QFileInfo>
#include <QGuiApplication>
#include <QMimeData>
#include <QRegularExpression>
#include <QUuid>

#include "chatrefs.h"
#include <QFileInfo>

#include "agentprograms.h"
#include "claudeagent.h"
#include "claudecode.h"
#include "claudecommands.h"
#include "claudeconversation.h"
#include "claudefollower.h"
#include "claudelive.h"
#include "claudestore.h"
#include "folderlinks.h"
#include "localchatreporter.h"
#include "localmodels.h"

// ---- TurnModel ----

QVariant TurnModel::data(const QModelIndex &index, int role) const {
    if (!index.isValid() || index.row() >= m_turns.size() || role != Qt::UserRole)
        return {};
    return m_turns.at(index.row());
}

static QString idOf(const QVariant &turn) {
    return turn.toMap().value("id").toString();
}

void TurnModel::setTurns(const QVariantList &turns) {
    int common = 0;
    while (common < m_turns.size() && common < turns.size() && idOf(m_turns[common]) == idOf(turns[common]))
        ++common;
    // Another conversation (the ids part ways): start over.
    if (common < m_turns.size() && common < turns.size()) {
        beginResetModel();
        m_turns = turns;
        endResetModel();
        emit countChanged();
        return;
    }
    for (int i = 0; i < common; ++i)
        if (m_turns[i] != turns[i]) {
            m_turns[i] = turns[i];
            emit dataChanged(index(i), index(i));
        }
    if (common < m_turns.size()) {
        beginRemoveRows({}, common, int(m_turns.size()) - 1);
        m_turns = m_turns.mid(0, common);
        endRemoveRows();
        emit countChanged();
    } else if (common < turns.size()) {
        beginInsertRows({}, common, int(turns.size()) - 1);
        m_turns = turns;
        endInsertRows();
        emit countChanged();
    }
}

// ---- Chat ----

namespace {

// The refusals only the server can explain: which sensitive data, which provider, how many requests (the web's `chat-failures.ts` and
// `local-turn.ts`).
const QStringList kExplained = {"model_key_missing", "model_key_refused", "model_retired",        "model_no_credit",
                                "free_limit_reached", "free_step_limit",  "free_unavailable",     "admin_only_model",
                                "open_run_limit",     "machine_offline",  "conversation_elsewhere", "turn_open",
                                "model_not_ready",    "turn_id_reused",   "model_no_room"};

QString newMessageId() {
    return QUuid::createUuid().toString(QUuid::WithoutBraces);
}

// "@Name (artefato:ID)": one line per chip, ahead of the text.
QString chipLine(const QString &id, const QString &name) {
    return QStringLiteral("@%1 (artefato:%2)").arg(name, id);
}

// The user's text of a turn split back into its chip lines and the message.
void splitChips(const QString &text, QVariantList *chips, QString *body) {
    static const QRegularExpression line("^@(.+) \\(artefato:([A-Za-z0-9_-]+)\\)$");
    QStringList lines = text.split('\n');
    while (!lines.isEmpty()) {
        const auto match = line.match(lines.first());
        if (!match.hasMatch())
            break;
        *chips << QVariantMap{{"id", match.captured(2)}, {"name", match.captured(1)}};
        lines.removeFirst();
    }
    *body = lines.join('\n');
}

} // namespace

Chat::Chat(ApiClient *api, Session *session, Workspace *workspace, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_workspace(workspace),
      m_picker(new ModelPicker(api, session, this)) {
    m_poll.setInterval(m_activePollMs);
    connect(&m_poll, &QTimer::timeout, this, &Chat::poll);
    connect(m_workspace, &Workspace::windowActiveChanged, this, [this] {
        applyPollInterval();
        if (m_workspace->windowActive())
            poll(); // what finished meanwhile shows at once
    });

    connect(m_workspace, &Workspace::newTabRequested, this, &Chat::newTab);
    connect(m_workspace, &Workspace::closeTabRequested, this, &Chat::closeActiveTab);
    connect(m_workspace, &Workspace::conversationRequested, this, &Chat::openConversation);
    connect(m_workspace, &Workspace::attachRequested, this, &Chat::addChip);
    connect(m_workspace, &Workspace::threadNamesRead, this, &Chat::nameLocalTabs);
    connect(m_workspace, &Workspace::nextTabRequested, this, &Chat::nextTab);
    connect(m_workspace, &Workspace::previousTabRequested, this, &Chat::previousTab);
    connect(m_workspace, &Workspace::interruptRequested, this, &Chat::interruptActive);
    connect(m_picker, &ModelPicker::changed, this, [this] {
        changed(); // where a new conversation goes follows the model
        emit composerChanged();
    });

    addTab({}, {});
    m_picker->setFront(activeKey());
    changed();
    refreshActive();
}

// ---- Accessors of the front tab ----

Chat::Tab *Chat::tab(const QString &key) {
    for (Tab &candidate : m_tabs)
        if (candidate.key == key)
            return &candidate;
    return nullptr;
}

Chat::Tab *Chat::front() {
    return m_active >= 0 && m_active < m_tabs.size() ? &m_tabs[m_active] : nullptr;
}

const Chat::Tab *Chat::front() const {
    return m_active >= 0 && m_active < m_tabs.size() ? &m_tabs[m_active] : nullptr;
}

QString Chat::activeKey() const {
    return front() ? front()->key : QString();
}

QString Chat::activeConversationId() const {
    return front() ? front()->id : QString();
}

QString Chat::activeKind() const {
    return front() ? front()->kind : QString("task");
}

bool Chat::activeRunning() const {
    if (front() && front()->isClaude())
        return front()->conversation && front()->conversation->running();
    return front() && !front()->id.isEmpty() && front()->request.isOpen();
}

bool Chat::activeLoading() const {
    if (front() && front()->isClaude())
        return front()->follower && !front()->follower->loaded();
    return front() && !front()->id.isEmpty() && !front()->loaded && !front()->gaveUp;
}

int Chat::indexOfConversation(const QString &id) const {
    if (id.isEmpty())
        return -1;
    for (int i = 0; i < m_tabs.size(); ++i)
        if (m_tabs[i].id == id || (!m_tabs[i].taskId.isEmpty() && m_tabs[i].taskId == id)) // a local chat is its task
            return i;
    return -1;
}

// ---- Tabs ----

Chat::Tab &Chat::addTab(const QString &id, const QString &title) {
    Tab created;
    created.key = QStringLiteral("t%1").arg(++m_counter);
    created.id = id;
    created.title = title;
    created.request.id = id;
    m_tabs << created;
    return m_tabs.last();
}

bool Chat::pristine(const Tab &candidate) const {
    return candidate.kind == "task" && candidate.id.isEmpty() && candidate.draft.trimmed().isEmpty() && candidate.chips.isEmpty()
           && !candidate.sending;
}

void Chat::activateIndex(int index) {
    if (index < 0 || index >= m_tabs.size())
        return;
    const bool moved = index != m_active;
    m_active = index;
    Tab &now = m_tabs[index];
    m_picker->setFront(now.key);
    if (now.gaveUp && !now.id.isEmpty()) {
        now.gaveUp = false;
        now.failures = 0;
    }
    changed();
    refreshActive();
    if (moved)
        emit draftChanged();
    emit composerChanged();
    if (!now.id.isEmpty() && !now.loaded)
        fetch(now.key);
    updatePolling();
}

void Chat::newTab() {
    addTab({}, {});
    activateIndex(int(m_tabs.size()) - 1);
}

QString Chat::openNewChat(const Project &project, const QString &folder) {
    // An empty front tab nobody typed in is the place for it, as for a conversation opened from the list.
    int index = m_active;
    if (!(front() && pristine(*front()))) {
        addTab({}, {});
        index = int(m_tabs.size()) - 1;
    }
    Tab &target = m_tabs[index];
    target.request.project = project;
    target.folder = folder;
    const QString key = target.key;
    m_active = -1; // force a full refresh even when the index is unchanged
    activateIndex(index);
    emit newChatOpened();
    return key;
}

void Chat::closeTab(const QString &key) {
    // A turn running in it asks first: closing ends the process.
    if (const Tab *t = tab(key); t && t->live && t->live->running()) {
        m_closeKey = key;
        m_closeConfirm = {{"kind", "tab"}, {"title", titleOf(*t)}, {"count", 1}};
        emit closeConfirmChanged();
        return;
    }
    removeTab(key);
}

void Chat::removeTab(const QString &key) {
    int index = -1;
    for (int i = 0; i < m_tabs.size(); ++i)
        if (m_tabs[i].key == key)
            index = i;
    if (index < 0)
        return;
    const QString frontKey = activeKey();
    if (m_tabs[index].local && m_reporter) {
        // Closing the tab ends the process: what was running was given up here.
        reportLocal(key);
        m_reporter->closeOpenTurns(m_tabs[index].program, m_tabs[index].claudeId, "interrupted"); // `cancelled` is only Esc
        m_tabs[index].localSent.clear(); // what the closing process still says is not news
        if (m_tabs[index].taskId.isEmpty())
            emit m_workspace->chatRunFailed(key); // nobody is left to name the card
    }
    releaseClaudeTab(m_tabs[index]);
    m_tabs.removeAt(index);
    m_picker->forget(key);
    if (m_tabs.isEmpty())
        addTab({}, {});
    // The tab that was in front stays in front; closing it brings its right
    // neighbour (or the one before) up.
    int next = m_active;
    if (frontKey == key)
        next = qMin(index, int(m_tabs.size()) - 1);
    else
        for (int i = 0; i < m_tabs.size(); ++i)
            if (m_tabs[i].key == frontKey)
                next = i;
    m_active = -1; // force a full refresh even when the index is unchanged
    activateIndex(next);
}

void Chat::closeActiveTab() {
    if (front())
        closeTab(front()->key);
}

void Chat::activate(const QString &key) {
    for (int i = 0; i < m_tabs.size(); ++i)
        if (m_tabs[i].key == key) {
            if (i != m_active)
                activateIndex(i);
            return;
        }
}

void Chat::openConversation(const QString &id, const QString &title) {
    if (id.isEmpty())
        return;
    const int existing = indexOfConversation(id);
    if (existing >= 0) {
        activateIndex(existing);
        return;
    }
    // An empty front tab nobody typed in is the place for it.
    if (front() && pristine(*front())) {
        front()->id = id;
        front()->title = title;
        front()->request.id = id;
        front()->request.project = {}; // what the new chat flow chose belongs to the chat that was not made
        const int index = m_active;
        m_active = -1;
        activateIndex(index);
        return;
    }
    addTab(id, title);
    activateIndex(int(m_tabs.size()) - 1);
}

// ---- What the window shows ----

QString Chat::titleOf(const Tab &candidate) const {
    return candidate.title;
}

QString Chat::effectiveRoute(const Tab &candidate) const {
    if (candidate.isClaude()) // answered by the Claude Code of this computer, from start to end
        return "local";
    if (!candidate.id.isEmpty()) // a conversation of the removed `hermes` route goes on as the Assistant's
        return candidate.request.route == "hermes" ? QStringLiteral("steps") : candidate.request.route;
    if (m_picker->computerOf(candidate.key).isValid())
        return "local";
    return ChatRules::routeOf(candidate.mode, {}, m_picker->sent(candidate.key).provider);
}

bool Chat::elsewhere() const {
    const Tab *current = front();
    return current && !current->isClaude() && !current->id.isEmpty() && current->request.route == "local"
           && m_picker->onComputer(current->key) && !m_picker->computerOf(current->key).isValid();
}

QString Chat::activeProgram() const {
    const Tab *t = front();
    if (!t)
        return {};
    if (t->isClaude())
        return t->program;
    if (t->request.route == "local")
        return t->request.localProgram.isEmpty() ? AgentPrograms::defaultId() : t->request.localProgram;
    return {};
}

QString Chat::programName(const QString &program) const {
    const AgentProgram *row = AgentPrograms::find(program);
    return row ? row->displayName() : program;
}

QString Chat::programLabel(const QString &program) const {
    return AgentPrograms::labelOf(program);
}

QString Chat::programLoginCommand(const QString &program) const {
    const AgentProgram *row = AgentPrograms::find(program);
    return row ? row->loginCommand : QString();
}

QString Chat::programUpdateCommand(const QString &program) const {
    const AgentProgram *row = AgentPrograms::find(program);
    return row ? row->updateCommand : QString();
}

QString Chat::route() const {
    return front() ? effectiveRoute(*front()) : QString();
}

QVariantList Chat::chips() const {
    QVariantList list;
    if (front())
        for (const Chip &chip : front()->chips)
            list << QVariantMap{{"id", chip.id}, {"name", chip.name}};
    return list;
}

QString Chat::draft() const {
    return front() ? front()->draft : QString();
}

QString Chat::sendError() const {
    return front() ? front()->sendError : QString();
}

QString Chat::sendErrorText() const {
    return front() ? front()->sendErrorText : QString();
}

QString Chat::notice() const {
    return front() ? front()->notice : QString();
}

bool Chat::sending() const {
    return front() && front()->sending;
}

bool Chat::canSend() const {
    const Tab *current = front();
    // A Claude Code Session is read only here (ticket 271); the live process of
    // ticket 272 lifts this for the ones it can write to.
    if (current && current->isClaude())
        return claudeWritable(*current) && !current->sending
               && (!current->draft.trimmed().isEmpty() || !current->images.isEmpty());
    return current && !current->sending && !current->draft.trimmed().isEmpty() && !elsewhere();
}

void Chat::changed(bool tabsToo) {
    if (!tabsToo)
        return;
    QVariantList list;
    for (int i = 0; i < m_tabs.size(); ++i) {
        const Tab &t = m_tabs[i];
        const bool claude = t.isClaude();
        list << QVariantMap{{"key", t.key},
                            {"id", t.local ? t.taskId : t.id},
                            {"local", t.local},
                            {"title", titleOf(t)},
                            {"running", claude ? (t.conversation && t.conversation->running())
                                               : (t.sending || (!t.id.isEmpty() && t.request.isOpen()))},
                            {"active", i == m_active},
                            {"projectName", t.request.project.name},
                            {"personal", t.request.project.personal},
                            {"projectGlyph", t.request.project.glyph},
                            {"projectHue", t.request.project.hue},
                            {"folder", t.folder},
                            {"route", effectiveRoute(t)},
                            {"kind", t.kind},
                            {"isClaude", claude}};
    }
    if (list != m_tabsVariant) {
        m_tabsVariant = list;
        emit tabsChanged();
    }
}

QVariantMap Chat::turnVariant(const Tab &owner, const Turn &turn) const {
    QVariantMap map = turn.toVariant();
    QVariantList refs;
    for (const ChatRef &ref : ChatRefs::of(turn))
        refs << ref.toVariant();
    map.insert("refs", refs);
    if (owner.isClaude()) {
        // A Claude turn's text is what was typed, whole; its trace is open until
        // the reader folds it (the set holds the folded ones), and each entry
        // opens on its own.
        QStringList opened;
        const QString prefix = turn.id + '\n';
        for (const QString &key : owner.openEntries)
            if (key.startsWith(prefix))
                opened << key.mid(prefix.size());
        opened.sort();
        map.insert("userText", turn.text);
        map.insert("userChips", QVariantList());
        map.insert("usage", owner.conversation ? owner.conversation->usageOf(turn.id) : QVariantMap());
        map.insert("traceOpen", !owner.openTraces.contains(turn.id));
        map.insert("openEntries", opened);
        map.insert("cards", owner.live ? owner.live->asks()->cards(turn.id) : QVariantList());
        return map;
    }
    QVariantList chips;
    QString body;
    splitChips(turn.text, &chips, &body);
    map.insert("userText", body);
    map.insert("userChips", chips);
    map.insert("traceOpen", owner.openTraces.contains(turn.id));
    return map;
}

void Chat::refreshActive() {
    QVariantMap request;
    QVariantList turns;
    if (const Tab *current = front(); current && current->isClaude()) {
        const bool working = current->conversation && current->conversation->running();
        request = {{"id", QString()},     {"key", current->key},         {"kind", "claude"}, {"route", "local"},
                   {"title", current->title}, {"status", working ? "running" : "completed"}, {"open", working}};
        if (current->local) {
            request.insert("local", true);
            request.insert("taskId", current->taskId);
            request.insert("project", current->request.project.toVariant());
        }
        if (current->conversation)
            for (const Turn &turn : current->conversation->turns())
                turns << turnVariant(*current, turn);
    } else if (current) {
        request = current->request.toVariant();
        request.insert("key", current->key);
        for (const Turn &turn : current->request.turns)
            turns << turnVariant(*current, turn);
    }
    // A conversation that could not be read has nothing new to show, but it is not loading any more.
    const bool loading = activeLoading();
    const bool different = request != m_activeRequest || turns != m_activeTurns || loading != m_activeLoading;
    m_activeLoading = loading;
    m_activeRequest = request;
    m_activeTurns = turns;
    m_turnsModel.setTurns(turns);
    if (different)
        emit activeChanged();
    syncWorkspace();
    refreshClaudeInfo();
}

void Chat::syncWorkspace() {
    const Tab *current = front();
    if (!current) {
        m_workspace->setActiveConversation({}, {}, false);
        m_workspace->setActiveClaudeSession({}, {}, {});
        return;
    }
    if (current->isClaude()) {
        // The session first: the panels that follow a folder go by it. The conversation is the local
        // chat's task (what the list highlights) in its project.
        const QVariantMap info = claudeInfo(*current);
        m_workspace->setActiveClaudeSession(current->claudeId, info.value("cwd").toString(), current->title);
        m_workspace->setActiveConversation(current->taskId, current->request.project.name,
                                           current->request.project.personal, current->request.project.id,
                                           current->request.project.glyph, current->request.project.hue);
        return;
    }
    m_workspace->setActiveClaudeSession({}, {}, {});
    m_workspace->setActiveConversation(current->id, current->request.project.name, current->request.project.personal,
                                       current->request.project.id, current->request.project.glyph,
                                       current->request.project.hue);
}

void Chat::toggleTrace(const QString &turnId) {
    Tab *current = front();
    if (!current || turnId.isEmpty())
        return;
    if (!current->openTraces.remove(turnId))
        current->openTraces.insert(turnId);
    refreshActive();
}

void Chat::toggleEntry(const QString &turnId, const QString &entryId) {
    Tab *current = front();
    if (!current || turnId.isEmpty() || entryId.isEmpty())
        return;
    const QString key = turnId + '\n' + entryId;
    if (!current->openEntries.remove(key))
        current->openEntries.insert(key);
    refreshActive();
}

void Chat::nextTab() {
    if (m_tabs.size() > 1)
        activateIndex((m_active + 1) % int(m_tabs.size()));
}

void Chat::previousTab() {
    if (m_tabs.size() > 1)
        activateIndex((m_active + int(m_tabs.size()) - 1) % int(m_tabs.size()));
}

// ---- Claude Code Sessions (ticket 271) ----

void Chat::setClaudeStore(ClaudeStore *store) {
    if (m_store)
        disconnect(m_store, nullptr, this, nullptr);
    m_store = store;
    if (m_store)
        connect(m_store, &ClaudeStore::changed, this, &Chat::claudeStoreChanged);
}

QString Chat::claudeTabKey(const QString &claudeId) const {
    for (const Tab &candidate : m_tabs)
        if (candidate.isClaude() && candidate.claudeId == claudeId)
            return candidate.key;
    return {};
}

ClaudeConversation *Chat::claudeConversation(const QString &claudeId) const {
    for (const Tab &candidate : m_tabs)
        if (candidate.isClaude() && candidate.claudeId == claudeId)
            return candidate.conversation;
    return nullptr;
}

void Chat::openClaudeSession(const QString &id, const QString &title, const Project &project) {
    if (id.isEmpty() || !m_store)
        return;
    if (const QString key = claudeTabKey(id); !key.isEmpty()) {
        activate(key);
        return;
    }
    const QVariantMap row = m_store->read(id);
    if (row.isEmpty())
        return;
    int index = m_active;
    if (!(front() && pristine(*front()))) {
        addTab({}, {});
        index = int(m_tabs.size()) - 1;
    }
    Tab &target = m_tabs[index];
    startClaudeTab(target, row);
    target.title = title;
    target.request.project = project;
    target.local = !project.id.isEmpty();
    target.localStarted = target.local;
    m_active = -1; // force a full refresh even when the index is unchanged
    activateIndex(index);
}

void Chat::startClaudeTab(Tab &t, const QVariantMap &row, const QString &program) {
    t.kind = "claude";
    t.program = program;
    t.claudeId = row.value("id").toString();
    t.claudeCwd = row.value("cwd").toString();
    t.title.clear();
    t.conversation = new ClaudeConversation(this);
    t.conversation->setRunning(row.value("open").toBool() && row.value("status").toString() == "busy");
    const QString key = t.key;
    connect(t.conversation, &ClaudeConversation::changed, this, [this, key] {
        reportLocal(key);
        changed();
        if (activeKey() == key)
            refreshActive();
    });
    if (const QString transcript = row.value("transcriptPath").toString(); !transcript.isEmpty()) {
        t.follower = new ClaudeTranscriptFollower(transcript, t.conversation, this);
        connect(t.follower, &ClaudeTranscriptFollower::loadedChanged, this, [this, key] {
            if (activeKey() == key)
                refreshActive();
        });
    }
}

void Chat::releaseClaudeTab(Tab &t) {
    if (t.live) {
        t.live->close(); // interrupts a running turn, closes the process; the session stays saved
        t.live->deleteLater();
        t.live = nullptr;
    }
    if (t.follower)
        t.follower->deleteLater();
    if (t.conversation)
        t.conversation->deleteLater();
    t.follower = nullptr;
    t.conversation = nullptr;
}

// A session of a tab opened, closed, started or stopped working somewhere: the tabs follow it.
void Chat::claudeStoreChanged() {
    bool any = false;
    for (Tab &t : m_tabs) {
        if (!t.isClaude())
            continue;
        const QVariantMap row = m_store->session(t.claudeId);
        any = true;
        if (!row.value("cwd").toString().isEmpty()) {
            t.claudeCwd = row.value("cwd").toString();
            if (t.live)
                t.live->adoptFolder(t.claudeCwd); // a worktree session: restarts work in it
        }
        if (t.conversation && !t.live) { // with its own process the tab knows better than the registry
            t.conversation->setRunning(row.value("open").toBool() && row.value("status").toString() == "busy");
            t.conversation->commit();
        }
    }
    if (!any)
        return;
    changed();
    refreshActive();
    emit composerChanged(); // opened or closed elsewhere: what can be sent changes
}

// The chat task of a local tab was named (or renamed): the tab shows that name.
void Chat::nameLocalTabs(const QVariantMap &names) {
    bool any = false;
    for (Tab &t : m_tabs) {
        if (!t.local || t.taskId.isEmpty())
            continue;
        const QString name = names.value(t.taskId).toString();
        if (name.isEmpty() || name == t.title)
            continue;
        t.title = name;
        any = true;
    }
    if (!any)
        return;
    changed();
    refreshActive();
}

bool Chat::openElsewhere(const Tab &t) const {
    // Only Claude Code keeps its sessions where the app can see who has them open.
    if (!t.isClaude() || t.program != "claude" || (t.live && t.live->alive()))
        return false;
    const QVariantMap row = m_store ? m_store->session(t.claudeId) : QVariantMap();
    return row.value("open").toBool() && row.value("pid").toLongLong() != t.ownedPid;
}

bool Chat::claudeWritable(const Tab &t) const {
    return clientOf(t.program) && !openElsewhere(t);
}

QVariantMap Chat::claudeInfo(const Tab &t) const {
    if (!t.isClaude())
        return {};
    const QVariantMap row = m_store ? m_store->session(t.claudeId) : QVariantMap();
    const bool open = row.value("open").toBool();
    const QString origin = row.value("origin").toString();
    const QString cwd = !row.value("cwd").toString().isEmpty() ? row.value("cwd").toString() : t.claudeCwd;
    const bool elsewhere = openElsewhere(t);
    QVariantMap startError;
    if (t.live && !t.live->error().isEmpty() && t.live->error().value("turnId").toString().isEmpty())
        startError = {{"kind", t.live->error().value("kind")}, {"detail", t.live->error().value("detail")}};
    return {{"id", t.claudeId},
            {"title", t.title},
            {"cwd", cwd},
            {"folderLabel", row.value("folderLabel").toString()},
            {"branch", row.value("branch").toString()},
            {"open", open},
            {"status", row.value("status").toString()},
            {"origin", origin},
            {"pid", row.value("pid").toLongLong()},
            {"known", !row.isEmpty()},
            {"loading", t.follower && !t.follower->loaded()},
            {"banner", elsewhere},
            {"openElsewhere", elsewhere},
            {"readOnly", !claudeWritable(t)},
            {"canContinueHere", elsewhere && clientOf(t.program) != nullptr},
            {"program", t.program},
            {"programName", AgentPrograms::find(t.program) ? AgentPrograms::find(t.program)->displayName() : t.program},
            {"loginCommand", AgentPrograms::find(t.program) ? AgentPrograms::find(t.program)->loginCommand : QString()},
            {"updateCommand", AgentPrograms::find(t.program) ? AgentPrograms::find(t.program)->updateCommand : QString()},
            {"setupDetail", t.setupDetail},
            {"hasModes", t.program == "claude"},
            {"live", t.live ? t.live->state() : QString("none")},
            {"running", t.live && t.live->running()},
            {"queue", t.live ? t.live->queue() : QVariantList()},
            {"error", t.live ? t.live->error() : QVariantMap()},
            {"usage", t.live ? t.live->usage() : QVariantMap()},
            {"setup", t.sending && !t.live ? QString("checking") : t.setupProblem},
            {"forked", !t.forkFrom.isEmpty()},
            {"permissionMode", t.live ? (t.live->permissionMode().isEmpty() ? QString("default") : t.live->permissionMode())
                                      : !t.permissionMode.isEmpty() ? t.permissionMode
                                                                    : QString("default")},
            {"bypass", t.live && t.live->acknowledgedMode() == "bypassPermissions"},
            {"pending", t.live ? t.live->asks()->pending() : QVariantList()},
            {"fresh", t.fresh},
            {"worktree", t.startWorktree},
            {"creatingWorktree", t.live && t.live->creatingWorktree()},
            {"opening", t.live && t.live->opening()},
            {"startError", startError},
            {"startedAt", t.live ? t.live->startedAtMs() : qint64(0)},
            {"elapsed", t.live ? t.live->elapsedSeconds() : 0}};
}

void Chat::refreshClaudeInfo() {
    const QVariantMap info = front() ? claudeInfo(*front()) : QVariantMap();
    if (info == m_activeClaude)
        return;
    m_activeClaude = info;
    emit claudeChanged();
}

// ---- Reading conversations ----

void Chat::setPollInterval(int milliseconds) {
    m_activePollMs = milliseconds;
    applyPollInterval();
}

void Chat::setConversationProject(const QString &conversationId, const Project &project) {
    for (Tab &candidate : m_tabs)
        if (candidate.id == conversationId)
            candidate.request.project = project;
    changed(true);
    refreshActive();
}

void Chat::setInactivePollInterval(int milliseconds) {
    m_inactivePollMs = milliseconds;
    applyPollInterval();
}

void Chat::applyPollInterval() {
    m_poll.setInterval(m_workspace->windowActive() ? m_activePollMs : m_inactivePollMs);
}

void Chat::fetch(const QString &key) {
    Tab *t = tab(key);
    if (!t || t->id.isEmpty() || t->fetching)
        return;
    t->fetching = true;
    m_api->getRequest(t->id, [this, key](const ApiReply<RequestDto> &reply) {
        Tab *t = tab(key);
        if (!t)
            return;
        t->fetching = false;
        if (!reply.ok()) {
            if (reply.error.kind == ApiError::NotFound || reply.error.kind == ApiError::Unauthorized) {
                // Not ours, not a chat, or signed out: nothing to wait for.
                t->gaveUp = true;
                t->loaded = true;
            } else if (++t->failures >= 5) {
                t->gaveUp = true;
            }
            changed();
            refreshActive();
            emit composerChanged();
            updatePolling();
            return;
        }
        t->failures = 0;
        const bool first = !t->loaded;
        const bool wasOpen = t->loaded && t->request.isOpen();
        // The composer shows the conversation's own model, or its computer's.
        if (first)
            m_picker->showConversation(key, reply.value);
        applyRequest(key, reply.value);
        if (wasOpen && !reply.value.isOpen())
            m_workspace->notifyTasksChanged();
    });
}

void Chat::applyRequest(const QString &key, const RequestDto &request) {
    Tab *t = tab(key);
    if (!t || t->isClaude()) // a local chat that took up its session on disk reads that, not the API
        return;
    RequestDto next = request;
    // A reply that does not know the route (the Assistente's bare id) keeps
    // what the tab already has.
    if (next.route.isEmpty())
        next.route = t->request.route;
    if (next.project.name.isEmpty())
        next.project = t->request.project;
    t->request = next;
    t->loaded = true;
    if (t->id.isEmpty())
        t->id = next.id;
    if (!next.title.isEmpty())
        t->title = next.title;
    changed();
    refreshActive();
    emit composerChanged();
    updatePolling();
    afterRequestRead(key);
}

void Chat::poll() {
    for (const Tab &candidate : std::as_const(m_tabs))
        if (!candidate.id.isEmpty() && !candidate.gaveUp && (candidate.request.isOpen() || !candidate.loaded))
            fetch(candidate.key);
}

void Chat::updatePolling() {
    bool needed = false;
    for (const Tab &candidate : std::as_const(m_tabs))
        needed = needed
                 || (!candidate.id.isEmpty() && !candidate.gaveUp && (candidate.request.isOpen() || !candidate.loaded));
    if (needed && !m_poll.isActive())
        m_poll.start();
    else if (!needed && m_poll.isActive())
        m_poll.stop();
}

// ---- Composer ----

void Chat::setDraft(const QString &text) {
    Tab *current = front();
    if (!current || current->draft == text)
        return;
    current->draft = text;
    // What was refused is not what is written now: consent to send sensitive data is for the text the person was warned about.
    static const QStringList about = {"tooLong", "terminalOnly", "modelRefused", "effortRefused", "sensitive", "notAVideo"};
    if (about.contains(current->sendError)) {
        current->sendError.clear();
        current->sendErrorText.clear();
    }
    current->slashIndex = 0;
    static const QRegularExpression slashWord("^/\\S*$");
    if (current->isClaude() && slashWord.match(text).hasMatch()) {
        // `/`: the session has to announce its commands, which it does once it runs.
        if (!current->prepareTried) {
            current->prepareTried = true;
            emit draftChanged();
            prepareClaude();
            emit composerChanged();
            return;
        }
    } else {
        current->prepareTried = false;
    }
    emit draftChanged();
    emit composerChanged();
}

void Chat::addChip(const QString &id, const QString &name) {
    Tab *current = front();
    if (!current || id.isEmpty())
        return;
    for (const Chip &chip : std::as_const(current->chips))
        if (chip.id == id)
            return;
    QString clean = name;
    clean.replace('\n', ' ');
    current->chips << Chip{id, clean.trimmed()};
    emit composerChanged();
}

void Chat::removeChip(const QString &id) {
    Tab *current = front();
    if (!current)
        return;
    for (int i = 0; i < current->chips.size(); ++i)
        if (current->chips[i].id == id) {
            current->chips.removeAt(i);
            emit composerChanged();
            return;
        }
}

// ---- Pictures for a Claude Code Session (ticket 276) ----

namespace {
constexpr int kMaxImages = 10;
constexpr qint64 kMaxImageFile = 40'000'000;
const QStringList kImageSuffixes = {"png", "jpg", "jpeg", "gif", "webp"};
} // namespace

QVariantList Chat::images() const {
    QVariantList list;
    if (front())
        for (const ImageAttachment &image : front()->images)
            list << QVariantMap{{"id", image.id},
                                {"name", image.name},
                                {"preview", image.image.preview},
                                {"width", image.image.width},
                                {"height", image.image.height}};
    return list;
}

bool Chat::addImage(const PreparedImage &image, const QString &name) {
    Tab *current = front();
    if (!current || !current->isClaude() || !claudeWritable(*current))
        return false;
    if (const AgentProgram *info = AgentPrograms::find(current->program); info && !info->needsFolder)
        return false; // a model chat is text only: no image, no file
    if (!image.ok || current->images.size() >= kMaxImages) {
        m_imageError = image.ok ? QStringLiteral("tooMany") : image.error;
        emit composerChanged();
        return false;
    }
    current->images << ImageAttachment{newMessageId(), name, image};
    m_imageError.clear();
    emit composerChanged();
    return true;
}

bool Chat::attachImageBytes(const QByteArray &bytes, const QString &name) {
    return addImage(prepareImage(bytes), name);
}

bool Chat::attachImageFiles(const QVariantList &urls) {
    bool any = false;
    for (const QVariant &value : urls) {
        const QString text = value.toString();
        const QString path = value.userType() == QMetaType::QUrl ? value.toUrl().toLocalFile()
                             : text.startsWith("file:")          ? QUrl(text).toLocalFile()
                                                                 : text;
        QFile file(path);
        if (path.isEmpty() || !file.exists() || file.size() > kMaxImageFile || !file.open(QIODevice::ReadOnly)) {
            m_imageError = "notAnImage";
            emit composerChanged();
            continue;
        }
        any = attachImageBytes(file.readAll(), QFileInfo(path).fileName()) || any;
    }
    return any;
}

bool Chat::pasteImage() {
    ClipboardContent content;
    if (m_clipboard) {
        content = m_clipboard();
    } else if (const QMimeData *mime = QGuiApplication::clipboard()->mimeData()) {
        content.hasText = mime->hasText();
        content.urls = mime->urls();
        if (mime->hasImage())
            content.image = qvariant_cast<QImage>(mime->imageData());
    }
    // Files copied in a file manager come as urls with their names as text: they are the pictures.
    QVariantList files;
    for (const QUrl &url : std::as_const(content.urls))
        if (url.isLocalFile() && kImageSuffixes.contains(QFileInfo(url.toLocalFile()).suffix().toLower()))
            files << url;
    if (!files.isEmpty())
        return attachImageFiles(files);
    // A picture copied from a page comes with its text; only a bare one is attached.
    if (content.image.isNull() || content.hasText)
        return false;
    return addImage(prepareImage(content.image), QStringLiteral("image.png"));
}

void Chat::removeImage(const QString &id) {
    Tab *current = front();
    if (!current)
        return;
    for (int i = 0; i < current->images.size(); ++i)
        if (current->images[i].id == id) {
            current->images.removeAt(i);
            m_imageError.clear();
            emit composerChanged();
            return;
        }
}

void Chat::loadAttachChoices() {
    if (m_attachLoading)
        return;
    m_attachLoading = true;
    emit attachChoicesChanged();
    m_api->listArtifactChoices([this](const ApiReply<QList<ArtifactChoice>> &reply) {
        m_attachLoading = false;
        if (reply.ok()) {
            m_attachChoices.clear();
            for (const ArtifactChoice &choice : reply.value)
                m_attachChoices << choice.toVariant();
        }
        emit attachChoicesChanged();
    });
}

QString Chat::encodedText(const Tab &candidate) const {
    QStringList lines;
    for (const Chip &chip : candidate.chips)
        lines << chipLine(chip.id, chip.name);
    lines << candidate.draft.trimmed();
    return lines.join('\n');
}

void Chat::send() {
    dispatch(false);
}

void Chat::sendAnyway() {
    if (sendError() == "sensitive")
        dispatch(true);
}

// What the message is, in the order of the web (`use-chat-sending.ts`): a command, the link of a video, a message to the model of a
// computer, or one to the server.
void Chat::dispatch(bool allowSensitive) {
    Tab *current = front();
    if (!current || !canSend())
        return;
    if (current->isClaude()) {
        sendClaude(*current);
        return;
    }
    if (encodedText(*current).size() > kMaxTextLength) {
        current->sendError = "tooLong";
        current->sendErrorText.clear();
        emit composerChanged();
        return;
    }
    const bool plain = current->chips.isEmpty();
    const ChatRules::Command command = plain ? ChatRules::parseCommand(current->draft) : ChatRules::Command();
    const QString conversationRoute = current->id.isEmpty() ? QString() : current->request.route;
    if (command.kind == "picker") {
        done(begin(*current, false).key, {});
        m_picker->show();
        return;
    }
    if (command.kind == "leave" && ChatRules::routeOf(current->mode, conversationRoute, {}) == "model") {
        current->mode = ChatRules::Mode::App;
        done(begin(*current, false).key, tr("Back to the agenda's assistant."));
        return;
    }
    const QString link = plain ? ChatRules::soleYouTubeLink(current->draft) : QString();
    Outgoing out = begin(*current, allowSensitive);
    if (!link.isEmpty()) {
        sendVideo(out, link);
    } else if (command.kind == "model") {
        out.text = command.text;
        enterModelMode(out, command.provider);
    } else if (m_picker->computerOf(out.key).isValid()) {
        sendToComputer(out);
    } else {
        sendToServer(out);
    }
}

// The message leaves the composer.
Chat::Outgoing Chat::begin(Tab &t, bool allowSensitive) {
    const Outgoing out{t.key, encodedText(t), t.draft, t.chips, allowSensitive};
    t.sending = true;
    t.sendError.clear();
    t.sendErrorText.clear();
    t.notice.clear();
    t.draft.clear();
    t.chips.clear();
    changed();
    emit draftChanged();
    emit composerChanged();
    return out;
}

// There is nothing more to do for it.
void Chat::done(const QString &key, const QString &notice) {
    Tab *t = tab(key);
    if (!t)
        return;
    t->sending = false;
    t->notice = notice;
    changed();
    emit composerChanged();
}

// It did not get there: the message goes back in the box, to be sent again.
void Chat::fail(const Outgoing &out, const QString &error, const QString &text) {
    Tab *t = tab(out.key);
    if (!t)
        return;
    t->sending = false;
    t->sendError = error;
    t->sendErrorText = text;
    if (t->draft.isEmpty() && t->chips.isEmpty()) {
        t->draft = out.draft;
        t->chips = out.chips;
    }
    changed();
    emit draftChanged();
    emit composerChanged();
}

void Chat::failWith(const Outgoing &out, const ApiError &error, const QString &route) {
    if (error.code == "sensitive_data") {
        fail(out, "sensitive", error.message);
    } else if (kExplained.contains(error.code) && !error.message.isEmpty()) {
        fail(out, "refused", error.message);
    } else if (route == "model" && error.kind == ApiError::NotFound) {
        if (Tab *t = tab(out.key))
            t->mode = ChatRules::Mode::Follow;
        m_picker->noteOff();
        fail(out, "modelOff");
    } else if (route == "local" && error.kind == ApiError::NotFound) {
        fail(out, "machineGone");
    } else if (error.kind == ApiError::Forbidden && route == "model") {
        fail(out, "forbidden");
    } else {
        fail(out, error.kind == ApiError::Invalid ? "invalid" : "unavailable");
    }
}

// `/modelo`, `/claude`, `/openai`, `/openrouter`: the conversation goes on with the model itself, and so does what came after the command.
void Chat::enterModelMode(const Outgoing &out, const QString &provider) {
    m_picker->whenRead([this, out, provider] {
        Tab *t = tab(out.key);
        if (!t)
            return;
        if (m_picker->status() == "error") {
            fail(out, "unavailable");
            return;
        }
        if (!m_picker->options().isValid()) {
            fail(out, "modelOff");
            return;
        }
        if (provider.isEmpty()) {
            m_picker->leaveComputer(out.key);
        } else if (!m_picker->chooseProvider(out.key, provider)) {
            fail(out, "refused", ModelRules::providerOffText(provider));
            return;
        }
        t = tab(out.key);
        t->mode = ChatRules::Mode::Model;
        if (out.text.isEmpty())
            done(out.key, m_picker->enteredText(out.key));
        else
            sendToServer(out);
    }, true);
}

// A message that is only the link of a video is a request for its transcription, with no model in the way.
void Chat::sendVideo(const Outgoing &out, const QString &link) {
    m_api->requestTranscription(link, [this, out](const ApiReply<TranscriptionRequest> &reply) {
        if (!reply.ok()) {
            if (reply.error.kind == ApiError::Invalid)
                fail(out, "notAVideo");
            else
                failWith(out, reply.error, "steps");
            return;
        }
        done(out.key, reply.value.created ? tr("The video is in the transcription queue. The artifact is already in today's Daily reading, and "
                                               "the text arrives when the transcription ends.")
                                          : tr("This video was already in the transcription queue. Nothing was duplicated."));
        m_workspace->notifyTasksChanged();
    });
}

// The same message tried again keeps its id, so the server counts it once.
QString Chat::messageIdFor(Tab &t, const QString &signature) {
    if (t.pendingId.isEmpty() || t.pendingPayload != signature) {
        t.pendingId = newMessageId();
        t.pendingPayload = signature;
    }
    return t.pendingId;
}

// A conversation of a computer goes on only there (ADR 0093): a message to a model of the list starts another, in the same project.
void Chat::leaveConversation(Tab &t) {
    const Project project = t.request.project;
    t.id.clear();
    t.title.clear();
    t.request = RequestDto();
    t.request.project = project;
    t.loaded = false;
    t.gaveUp = false;
    t.viaMachine = false;
    t.openTraces.clear();
    m_picker->leaveComputer(t.key);
}

void Chat::sendToServer(const Outgoing &out) {
    // The first message may leave before the models were read: the choice decides the route.
    m_picker->whenRead([this, out] {
        Tab *t = tab(out.key);
        if (!t)
            return;
        if (!t->id.isEmpty() && t->request.route == "local")
            leaveConversation(*t);
        t = tab(out.key);
        const ModelChoice model = m_picker->sent(out.key);
        const QString route = ChatRules::routeOf(t->mode, t->id.isEmpty() ? QString() : t->request.route, model.provider);
        if (route == "model" && !model.isValid()) {
            t->mode = ChatRules::Mode::Follow;
            fail(out, m_picker->status() == "error" ? "unavailable" : "modelOff");
            return;
        }
        SendRequest request;
        request.route = route;
        request.userId = m_session->userId();
        request.text = out.text;
        request.sessionId = t->id;
        request.clientMessageId = messageIdFor(*t, route + '\n' + out.text);
        request.model = model;
        request.allowSensitive = out.allowSensitive;
        // A new conversation starts in the project the new chat flow chose (ticket 285); the next
        // messages of it stay where the server holds it.
        const bool startsConversation = t->id.isEmpty();
        if (startsConversation)
            request.projectId = t->request.project.id;
        if (route == "steps" && !out.chips.isEmpty()) {
            request.contextScreen = "artifact";
            request.contextEntityId = out.chips.first().id;
        }
        const QString messageId = request.clientMessageId;
        // The card of a new chat is in the execution drawer from now on, "preparing" (ticket 285),
        // under the message's id until the server says which task it is.
        if (startsConversation)
            emit m_workspace->chatRunStarted(messageId, out.text.section('\n', -1).left(60), t->request.project);
        m_api->sendRequest(request, [this, out, route, startsConversation, messageId](const ApiReply<RequestDto> &reply) {
            if (startsConversation) {
                if (reply.ok())
                    emit m_workspace->chatRunIdentified(messageId, reply.value.id);
                else
                    emit m_workspace->chatRunFailed(messageId);
            }
            if (!reply.ok()) {
                failWith(out, reply.error, route);
                return;
            }
            RequestDto fresh;
            fresh.route = route;
            fresh.status = route == "steps" ? "preparing" : "queued";
            accepted(out, reply.value, fresh, messageId);
        });
    });
}

// The API opens the turn and hands it to the app of that computer (this one's too), which runs the model there; from here on the
// conversation is followed like any other. Only the text goes.
void Chat::sendToComputer(const Outgoing &out) {
    Tab *t = tab(out.key);
    const ComputerTarget target = m_picker->computerOf(out.key);
    // Of another computer, or of the server: the message starts one there.
    if (!t->id.isEmpty() && (t->request.route != "local" || t->request.machineId != target.machineId)) {
        leaveConversation(*t);
        m_picker->useComputer(out.key, target);
    }
    MachineTurn turn;
    turn.id = messageIdFor(*t, "local\n" + target.machineId + '\n' + target.modelId + '\n' + out.text);
    turn.modelId = target.modelId;
    turn.message = out.text;
    turn.sessionId = t->id;
    turn.allowSensitive = out.allowSensitive;
    const bool startsConversation = t->id.isEmpty();
    if (startsConversation) {
        turn.projectId = t->request.project.id;
        emit m_workspace->chatRunStarted(turn.id, out.text.section('\n', -1).left(60), t->request.project);
    }
    m_api->sendMachineTurn(target.machineId, turn, [this, out, target, startsConversation, messageId = turn.id](const ApiReply<RequestDto> &reply) {
        if (startsConversation) {
            if (reply.ok())
                emit m_workspace->chatRunIdentified(messageId, reply.value.id);
            else
                emit m_workspace->chatRunFailed(messageId);
        }
        if (!reply.ok()) {
            failWith(out, reply.error, "local");
            return;
        }
        if (Tab *t = tab(out.key))
            t->viaMachine = true;
        RequestDto fresh;
        fresh.route = "local";
        fresh.status = "queued";
        fresh.localProgram = "local-model";
        fresh.localModel = target.name;
        fresh.machineId = target.machineId;
        fresh.machineOnline = true;
        accepted(out, reply.value, fresh, messageId);
    });
}

// The server took the message: `answer` is the conversation it is in, maybe only its id; `fresh`, what is known of one just made.
void Chat::accepted(const Outgoing &out, const RequestDto &answer, const RequestDto &fresh, const QString &messageId) {
    if (Tab *t = tab(out.key)) {
        t->sending = false;
        t->pendingId.clear();
        t->pendingPayload.clear();
        const bool same = t->id == answer.id;
        RequestDto next = !answer.turns.isEmpty() ? answer : same ? t->request : fresh;
        next.id = answer.id;
        next.route = fresh.route;
        if (next.kind.isEmpty())
            next.kind = "chat";
        // The message shows at once, before the next read brings the real turn.
        const bool known = std::any_of(next.turns.cbegin(), next.turns.cend(), [&](const Turn &turn) { return turn.id == messageId; });
        if (!known) {
            Turn sent;
            sent.id = messageId;
            sent.route = fresh.route;
            sent.status = "running";
            sent.text = out.text;
            sent.createdAt = QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
            next.turns << sent;
        }
        if (!next.isOpen())
            next.status = fresh.status;
        t->id = next.id;
        if (!same) // a message of another route is in another conversation, with another name
            t->title = out.text.section('\n', -1).left(60);
        applyRequest(out.key, next);
    }
    m_workspace->notifyTasksChanged();
    fetch(out.key);
    updatePolling();
}

void Chat::cancel() {
    if (front() && front()->isClaude()) {
        if (front()->live)
            front()->live->interrupt();
        return;
    }
    const Tab *current = front();
    if (!current || current->id.isEmpty() || !current->request.isOpen())
        return;
    const QString key = current->key;
    m_api->cancelRequest(current->id, [this, key](const ApiReply<RequestDto> &reply) {
        Q_UNUSED(reply);
        // The cancel answer may carry no turns: read the conversation again.
        m_workspace->notifyTasksChanged();
        fetch(key);
    });
}

// ---- Writing to a Claude Code Session (ticket 272) ----

void Chat::setClaudeCode(ClaudeCode *code) {
    if (m_claudeClient) {
        m_clients.remove(QStringLiteral("claude"));
        delete m_claudeClient;
        m_claudeClient = nullptr;
    }
    if (code) {
        m_claudeClient = new ClaudeAgentClient(code, this);
        m_clients.insert(QStringLiteral("claude"), m_claudeClient);
    }
    refreshClaudeInfo();
    emit composerChanged();
}

void Chat::setAgentClient(AgentClient *client) {
    if (!client)
        return;
    m_clients.insert(client->program(), client);
    refreshClaudeInfo();
    emit composerChanged();
}

AgentClient *Chat::clientOf(const QString &program) const {
    return m_clients.value(program, nullptr);
}

bool Chat::holdsLocalSession(const QString &sessionId) const {
    for (const Tab &t : m_tabs)
        if (t.program == QLatin1String("local-model") && t.live && t.live->sessionId() == sessionId)
            return true;
    return false;
}

QVariantList Chat::availablePrograms() const {
    QVariantList out;
    for (const AgentProgram &program : AgentPrograms::all())
        if (AgentClient *client = clientOf(program.id); client && client->offered())
            out << program.toVariant();
    return out;
}

bool Chat::noteSetup(Tab &t, const AgentSetup &setup) {
    t.setupDetail = setup.version;
    if (setup.state == AgentSetup::Ready) {
        m_setups.insert(t.program, QStringLiteral("ready"));
        t.setupProblem.clear();
        return true;
    }
    const QString name = setup.state == AgentSetup::Missing       ? QStringLiteral("missing")
                         : setup.state == AgentSetup::NotLoggedIn ? QStringLiteral("notLoggedIn")
                         : setup.state == AgentSetup::Outdated    ? QStringLiteral("outdated")
                                                                  : QStringLiteral("unsupported");
    m_setups.insert(t.program, name);
    t.setupProblem = name; // the draft stays where it is
    return false;
}

AgentSession *Chat::claudeLive(const QString &claudeId) const {
    for (const Tab &candidate : m_tabs)
        if (candidate.isClaude() && candidate.claudeId == claudeId)
            return candidate.live;
    return nullptr;
}

int Chat::claudeRunningCount() const {
    int count = 0;
    for (const Tab &candidate : m_tabs)
        if (candidate.live && candidate.live->running())
            ++count;
    return count;
}

AgentSession *Chat::ensureLive(Tab &t) {
    AgentClient *client = clientOf(t.program);
    if (t.live || !client || !t.isClaude() || !t.conversation)
        return t.live;
    AgentOpenOptions options;
    options.cwd = !t.claudeCwd.isEmpty() ? t.claudeCwd : t.conversation->cwd();
    if (t.fresh) {
        // Made here: a session with this id does not exist yet, so it is started, not resumed.
        options.sessionId = t.claudeId;
        options.name = t.startName;
        options.useWorktree = t.startWorktree;
        options.worktree = t.startWorktreeName;
    } else if (!t.forkFrom.isEmpty()) {
        options.resumeId = t.forkFrom;
        options.fork = true;
        options.sessionId = t.claudeId;
    } else {
        options.resumeId = t.claudeId;
    }
    options.permissionMode = t.permissionMode;
    options.model = t.localModel;
    AgentSession *live = client->openSession(t.conversation, options, this);
    t.live = live;
    const QString key = t.key;
    connect(live, &AgentSession::changed, this, [this, key, live] {
        const QString kind = live->error().value("kind").toString();
        if (kind == "auth" || kind == "missing" || kind == "version" || kind == "outdated" || kind == "permission")
            if (const Tab *owner = tab(key))
                m_setups.remove(owner->program); // check again at the next message
        reportLocal(key);
        changed();
        if (activeKey() == key)
            refreshActive();
        emit composerChanged();
    });
    connect(live, &AgentSession::elapsedChanged, this, [this, key] {
        if (activeKey() == key)
            refreshClaudeInfo();
    });
    connect(live, &AgentSession::turnFinished, this, [this, key, live](bool failed, bool interrupted) {
        reportLocal(key);
        // A message whose turn never began (the process could not start) must not stay open.
        if (const Tab *owner = tab(key); failed && owner && owner->local && m_reporter && !live->running())
            m_reporter->closeOpenTurns(owner->program, owner->claudeId, "failed");
        if (!interrupted)
            notifyClaude(key, failed ? tr("The turn failed") : tr("The turn is done"));
    });
    connect(live->asks(), &ClaudeAsks::changed, this, [this, key] { reportLocal(key); });
    connect(live->asks(), &ClaudeAsks::asked, this, [this, key](const QVariantMap &card) {
        const QString kind = card.value("kind").toString();
        const Tab *owner = tab(key);
        if (owner && owner->program != "claude") {
            const QString name = AgentPrograms::find(owner->program) ? AgentPrograms::find(owner->program)->displayName() : owner->program;
            notifyClaude(key, kind == "question" ? tr("%1 asks you a question").arg(name)
                                                 : tr("%1 asks permission to use %2").arg(name, card.value("tool").toString()));
            return;
        }
        notifyClaude(key, kind == "question" ? tr("Claude asks you a question")
                          : kind == "plan"   ? tr("Claude waits for your approval of the plan")
                                             : tr("Claude asks permission to use %1").arg(card.value("tool").toString()));
    });
    connect(live, &AgentSession::pidChanged, this, [this, key](qint64 pid) {
        if (Tab *owner = tab(key); owner && pid)
            owner->ownedPid = pid; // its registration is this tab's own, not "open elsewhere"
    });
    connect(live, &AgentSession::sessionIdChanged, this, [this, key](const QString &id, const QString &previous) {
        // `/clear`: the process is another conversation now.
        if (Tab *owner = tab(key)) {
            owner->claudeId = id;
            owner->forkFrom.clear();
            if (owner->local) { // another conversation, so another chat task
                // Nothing of the one left behind is heard of again: its open turn (the `/clear`) is over.
                if (m_reporter)
                    m_reporter->closeOpenTurns(owner->program, previous, "completed");
                owner->taskId.clear();
                owner->localStarted = false;
                owner->localSent.clear();
                owner->localStatus.clear();
                owner->localText.clear();
                owner->title.clear(); // its first message names it
                owner->startName.clear();
            }
        }
        changed();
        refreshClaudeInfo();
        if (activeKey() == key)
            refreshActive();
    });
    connect(live, &AgentSession::settingRefused, this, [this, key](const QString &what) {
        if (Tab *owner = tab(key))
            owner->sendError = what == "model" ? "modelRefused" : "effortRefused";
        emit composerChanged();
    });
    connect(live, &AgentSession::sessionConfirmed, this, [this, key](const QString &id) {
        if (Tab *owner = tab(key)) {
            owner->forkFrom.clear(); // the copy exists: a restart resumes it
            if (owner->sessionPending && !id.isEmpty()) {
                // The program made the session and said its id: from now on that is what the chat is called, and the turns
                // that waited for it are told.
                owner->claudeId = id;
                owner->sessionPending = false;
            }
        }
        reportLocal(key);
        refreshClaudeInfo();
    });
    // The history is read before anything is written: the process writes to the same
    // file, and what it adds comes through the live lines from then on.
    if (t.follower) {
        QPointer<ClaudeTranscriptFollower> follower = t.follower;
        if (follower->loaded()) {
            follower->deleteLater();
            t.follower = nullptr;
        } else {
            live->setHeld(true);
            connect(follower, &ClaudeTranscriptFollower::loadedChanged, live, [this, key, live, follower] {
                if (!follower || !follower->loaded())
                    return;
                follower->deleteLater();
                if (Tab *owner = tab(key))
                    owner->follower = nullptr;
                live->setHeld(false);
                if (activeKey() == key)
                    refreshActive();
            });
        }
    }
    return live;
}

void Chat::sendClaude(Tab &t) {
    const QString key = t.key;
    const QString draft = t.draft; // as typed: what is still exactly this after the check is what was sent
    const QString text = draft.trimmed();
    const QList<ImageAttachment> images = t.images;
    t.sendError.clear();
    t.setupProblem.clear();
    if (interceptClaudeCommand(t, text))
        return;
    if (setupOf(t.program) == "ready") {
        performClaudeSend(key, text, images, draft);
        return;
    }
    // Is the program there, and signed in? Asked once, and again after a failure that says it is not.
    t.sending = true;
    emit composerChanged();
    refreshClaudeInfo();
    clientOf(t.program)->checkSetup([this, key, text, images, draft](const AgentSetup &setup) {
        Tab *owner = tab(key);
        if (!owner)
            return;
        owner->sending = false;
        if (noteSetup(*owner, setup)) {
            performClaudeSend(key, text, images, draft);
            return;
        }
        emit composerChanged();
        refreshClaudeInfo();
    });
}

void Chat::performClaudeSend(const QString &key, const QString &text, const QList<ImageAttachment> &images, const QString &draft) {
    Tab *owner = tab(key);
    if (!owner)
        return;
    // The setup check took a while: whoever else opened the session meanwhile keeps it, and the
    // draft stays where it is.
    if (!claudeWritable(*owner)) {
        emit composerChanged();
        refreshClaudeInfo();
        return;
    }
    AgentSession *live = ensureLive(*owner);
    if (!live)
        return;
    const bool idle = !live->running(); // a message behind a running turn is told once it starts
    QString turnId, sentText = text;
    // What was sent leaves the composer; what was typed or attached while the check ran stays.
    if (owner->draft == draft)
        owner->draft.clear();
    owner->images.removeIf([&images](const ImageAttachment &kept) {
        return std::any_of(images.cbegin(), images.cend(), [&kept](const ImageAttachment &sent) { return sent.id == kept.id; });
    });
    m_imageError.clear();
    emit draftChanged();
    if (images.isEmpty()) {
        turnId = live->send(text);
    } else {
        // Like the terminal: "[Image #1]" in the text says where each picture belongs.
        QStringList markers;
        QList<ClaudeImage> blocks;
        for (const ImageAttachment &image : images) {
            markers << QStringLiteral("[Image #%1]").arg(markers.size() + 1);
            blocks << ClaudeImage{image.image.mediaType, image.image.data};
        }
        sentText = text.isEmpty() ? markers.join(' ') : markers.join(' ') + ' ' + text;
        turnId = live->send(sentText, blocks);
    }
    noteLocalSend(key, turnId, sentText, idle);
    emit composerChanged();
    changed();
    refreshActive();
}

// ---- Local chats (ticket 288) ----

void Chat::setLocalReporter(LocalChatReporter *reporter) {
    if (m_reporter)
        disconnect(m_reporter, nullptr, this, nullptr);
    m_reporter = reporter;
    if (!m_reporter)
        return;
    connect(m_reporter, &LocalChatReporter::taskIdentified, this, [this](const QString &program, const QString &sessionId, const QString &taskId) {
        bool any = false;
        for (Tab &t : m_tabs) {
            if (!t.local || t.program != program || t.claudeId != sessionId || t.taskId == taskId)
                continue;
            t.taskId = taskId;
            any = true;
            emit m_workspace->chatRunIdentified(t.key, taskId);
        }
        if (any) {
            changed();
            refreshActive();
        }
    });
    connect(m_reporter, &LocalChatReporter::refused, this, [this](const QString &program, const QString &sessionId) {
        for (const Tab &t : std::as_const(m_tabs))
            if (t.local && t.program == program && t.claudeId == sessionId)
                emit m_workspace->chatRunFailed(t.key);
    });
}

void Chat::noteLocalSend(const QString &key, const QString &turnId, const QString &text, bool idle) {
    Tab *t = tab(key);
    if (!t || !t->local || !m_reporter || turnId.isEmpty())
        return;
    t->localSent.insert(turnId);
    if (!t->localStarted) {
        t->localStarted = true;
        // Until the task is named, the chat is its first message.
        if (t->title.isEmpty())
            t->title = LocalChatReporter::redacted(text.section('\n', 0, 0)).left(60);
        // The card is in the execution drawer from the first message, before the API knows of it.
        emit m_workspace->chatRunStarted(t->key, t->title, t->request.project);
    }
    if (idle && !t->localStatus.contains(turnId)) {
        bool begun = false;
        for (const Turn &turn : t->conversation->turns())
            begun = begun || turn.id == turnId;
        if (!begun) { // the process, or the worktree hook, is still starting
            Turn queued;
            queued.id = turnId;
            queued.text = text;
            tellLocal(*t, queued, "preparing");
        }
    }
    reportLocal(key);
}

void Chat::tellLocal(Tab &t, const Turn &turn, const QString &status) {
    if (t.sessionPending)
        return; // the program has not said the id of its session: what is told then goes under that id
    t.localStatus.insert(turn.id, status);
    t.localText.insert(turn.id, turn.text);
    // The only title sent is the name the person gave the session: without one the API titles the task.
    m_reporter->report(t.program, t.claudeId, t.request.project.id, localSnapshot(t, turn, status), t.startName);
}

// Tells the API what changed in the turns made from here: running, waiting for an answer, or how one ended.
void Chat::reportLocal(const QString &key) {
    Tab *t = tab(key);
    if (!t || !t->local || !m_reporter || !t->conversation || t->localSent.isEmpty() || t->sessionPending)
        return;
    const QList<Turn> turns = t->conversation->turns();
    for (int i = 0; i < turns.size(); ++i) {
        const Turn &turn = turns[i];
        if (!t->localSent.contains(turn.id))
            continue;
        const QString was = t->localStatus.value(turn.id);
        if (isFinalLocalStatus(was))
            continue;
        QString status;
        if (turn.status == "failed") // a `claude` that died mid turn did not fail: it was cut off
            status = turn.errorCode == "process_exited" ? "interrupted" : "failed";
        else if (turn.status == "interrupted") // Esc
            status = "cancelled";
        else if (i == turns.size() - 1 && t->live && t->live->turnOpen())
            status = !t->live->ready() ? "preparing" // the process, or the worktree hook, is still starting
                     : t->live->asks()->pending().isEmpty() ? "running"
                                                            : "waiting";
        else
            status = "completed";
        if (status != was || turn.text != t->localText.value(turn.id)) // a queued message joined the turn
            tellLocal(*t, turn, status);
    }
}

LocalTurnReport Chat::localSnapshot(Tab &t, const Turn &turn, const QString &status) {
    LocalTurnReport report;
    report.id = turn.id;
    report.message = turn.text.isEmpty() ? QStringLiteral("-") : turn.text;
    report.status = status;
    report.answer = turn.message;
    for (const TraceEntry &entry : turn.traceEntries)
        if (entry.kind == "tool" || entry.kind == "agent")
            report.trace << LocalTraceItem{entry.kind == "agent" ? QStringLiteral("Agent") : entry.label, entry.summary};
    if (t.live) {
        const QVariantMap failure = t.live->error();
        if (report.answer.isEmpty() && status == "failed" && failure.value("turnId").toString() == turn.id)
            report.answer = failure.value("detail").toString();
        report.effort = t.live->effort();
    }
    const QVariantMap usage = t.conversation ? t.conversation->usageOf(turn.id) : QVariantMap();
    if (const AgentProgram *info = AgentPrograms::find(t.program); info && !info->needsFolder) {
        // The contract asks the model on every turn of a local model, also the ones still running or failed.
        const QString value = t.live && !t.live->modelValue().isEmpty() ? t.live->modelValue() : t.localModel;
        const LocalModel *chosen = LocalModels::find(value);
        report.model = chosen ? chosen->name : value;
    }
    if (!usage.isEmpty()) {
        if (!usage.value("model").toString().isEmpty())
            report.model = usage.value("model").toString();
        report.inputTokens = usage.value("inputTokens").toLongLong();
        report.outputTokens = usage.value("outputTokens").toLongLong();
        report.costUsd = usage.value("costUsd").toDouble();
    }
    QString &startedAt = t.localStartedAt[turn.id];
    if (startedAt.isEmpty())
        startedAt = QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
    report.startedAt = startedAt;
    return report;
}

// A local chat read from the API (opened from the list): when this computer holds its Claude Code
// session and the folder of its project is here, the session is resumed; else it is only read.
void Chat::afterRequestRead(const QString &key) {
    Tab *t = tab(key);
    if (!t || t->isClaude() || t->viaMachine || t->request.route != "local" || t->request.localSessionId.isEmpty())
        return;
    const QString program = t->request.localProgram;
    if (!AgentPrograms::find(program) || !clientOf(program))
        return;
    // A program with no folder (a model of this computer) is resumed from the history this computer keeps, with no folder to find.
    if (!AgentPrograms::find(program)->needsFolder) {
        if (!clientOf(program)->canResume(t->request.localSessionId))
            return;
        adoptLocal(key);
        return;
    }
    // Claude Code's session is read from its files; another program's is resumed by the program itself.
    if ((program == "claude" && !m_store) || !m_folderLinks || !m_folderLinks->folderExists(t->request.project.id))
        return;
    adoptLocal(key);
}

void Chat::adoptLocal(const QString &key) {
    Tab *t = tab(key);
    if (!t)
        return;
    const QString sessionId = t->request.localSessionId;
    const QString program = t->request.localProgram;
    QVariantMap row;
    if (program == "claude") {
        row = m_store->read(sessionId);
        const QString cwd = row.value("cwd").toString();
        if (!row.value("hasTranscript").toBool() || (!cwd.isEmpty() && !QFileInfo(cwd).isDir()))
            return;
    } else if (!AgentPrograms::find(program)->needsFolder) {
        row = {{"id", sessionId}, {"cwd", QString()}, {"open", false}, {"status", QString()}, {"transcriptPath", QString()}};
    } else {
        const QString folder = m_folderLinks->folderOf(t->request.project.id);
        if (folder.isEmpty() || !QFileInfo(folder).isDir())
            return;
        row = {{"id", sessionId}, {"cwd", folder}, {"open", false}, {"status", QString()}, {"transcriptPath", QString()}};
    }
    const QString taskId = t->id;
    const QString title = t->title;
    // The session already has a tab (the chat just made here, listed before its report answered): that one.
    if (const QString open = claudeTabKey(sessionId); !open.isEmpty()) {
        Tab *existing = tab(open);
        existing->local = true;
        existing->localStarted = true;
        existing->taskId = taskId;
        existing->request.project = t->request.project;
        const bool wasFront = activeKey() == key;
        if (wasFront)
            activate(open);
        removeTab(key);
        return;
    }
    startClaudeTab(*t, row, program);
    t->local = true;
    t->localStarted = true;
    t->taskId = taskId;
    t->id.clear(); // nothing asks the API about the tab from now on: the session on disk is what it shows (or the program's own replay)
    t->folder = m_folderLinks ? m_folderLinks->folderOf(t->request.project.id) : QString();
    t->title = title;
    if (t->claudeCwd.isEmpty())
        t->claudeCwd = t->folder;
    // A program that keeps its sessions to itself shows the history only when it is started and replays it.
    if (program != "claude")
        if (AgentSession *live = ensureLive(*t))
            live->prepare();
    changed();
    if (activeKey() == key)
        refreshActive();
    emit composerChanged();
    updatePolling();
}

void Chat::notifyClaude(const QString &key, const QString &body) {
    if (!m_notifier || m_workspace->windowActive())
        return;
    if (const Tab *owner = tab(key))
        m_notifier(owner->title.isEmpty() ? (AgentPrograms::find(owner->program) ? AgentPrograms::find(owner->program)->displayName() : tr("Claude Code")) : owner->title, body);
}

void Chat::answerClaudeAsk(const QString &requestId, const QString &choice) {
    if (front() && front()->live)
        front()->live->asks()->answer(requestId, choice);
}

void Chat::chooseClaudeOption(const QString &requestId, int question, const QString &label) {
    if (front() && front()->live)
        front()->live->asks()->chooseOption(requestId, question, label);
}

void Chat::setClaudeOther(const QString &requestId, int question, const QString &text) {
    if (front() && front()->live)
        front()->live->asks()->setOther(requestId, question, text);
}

void Chat::submitClaudeQuestion(const QString &requestId) {
    if (front() && front()->live)
        front()->live->asks()->submitQuestion(requestId);
}

void Chat::setClaudePermissionMode(const QString &mode) {
    Tab *current = front();
    if (!current || !current->isClaude() || current->program != "claude" || !ClaudeLiveSession::isOfferedMode(mode))
        return;
    if (current->live)
        current->live->setPermissionMode(mode); // the process answers for itself, and takes it back if it refuses
    else
        current->permissionMode = mode;
    refreshClaudeInfo();
    emit composerChanged();
}

QString Chat::openNewLocalChat(const Project &project, const QString &folder, const QString &program, const QString &name,
                               bool useWorktree, const QString &worktree, const QString &model) {
    const AgentProgram *info = AgentPrograms::find(program);
    if (!info || !clientOf(program) || (info->needsFolder && folder.isEmpty()))
        return {};
    if (!info->needsFolder && !LocalModels::find(model))
        return {}; // a model chat opens on a model of the catalog
    const QVariantMap row{{"id", QUuid::createUuid().toString(QUuid::WithoutBraces)},
                          {"cwd", folder},
                          {"open", false},
                          {"status", QString()},
                          {"transcriptPath", QString()}};
    Tab *target = nullptr;
    if (front() && pristine(*front())) {
        target = front();
    } else {
        target = &addTab({}, {});
    }
    startClaudeTab(*target, row, program);
    target->title = name;
    target->request.project = project;
    target->local = !project.id.isEmpty();
    target->folder = target->local ? folder : QString();
    target->localModel = info->needsFolder ? QString() : model;
    target->fresh = true;
    target->sessionPending = !info->appMakesSessionId;
    target->startName = info->startOptions ? name : QString();
    target->startWorktree = info->startOptions && useWorktree;
    target->startWorktreeName = info->startOptions ? worktree : QString();
    const QString key = target->key;
    int index = 0;
    for (int i = 0; i < m_tabs.size(); ++i)
        if (m_tabs[i].key == key)
            index = i;
    m_active = -1;
    activateIndex(index);
    beginNewClaude(key);
    return key;
}

// The same check as a first message (is `claude` there, signed in?), then the process.
void Chat::beginNewClaude(const QString &key) {
    Tab *owner = tab(key);
    if (!owner)
        return;
    if (setupOf(owner->program) == "ready") {
        startFreshProcess(key);
        return;
    }
    owner->sending = true;
    emit composerChanged();
    refreshClaudeInfo();
    clientOf(owner->program)->checkSetup([this, key](const AgentSetup &setup) {
        Tab *current = tab(key);
        if (!current)
            return;
        current->sending = false;
        if (noteSetup(*current, setup)) {
            startFreshProcess(key);
            return;
        }
        emit composerChanged();
        refreshClaudeInfo();
    });
}

void Chat::startFreshProcess(const QString &key) {
    Tab *owner = tab(key);
    if (!owner)
        return;
    if (AgentSession *live = ensureLive(*owner))
        live->start();
    emit composerChanged();
    changed();
    refreshActive();
}

void Chat::retryClaudeStart() {
    Tab *current = front();
    if (!current || !current->live || !claudeWritable(*current))
        return;
    current->live->start();
    emit composerChanged();
    changed();
    refreshActive();
}

void Chat::retryClaude() {
    Tab *current = front();
    if (!current || !current->live || !claudeWritable(*current))
        return;
    const QString key = current->key;
    bool idle = !current->live->running();
    // A message of a local chat sent again is told like any other.
    for (const auto &[turnId, text] : current->live->retry()) {
        noteLocalSend(key, turnId, text, idle);
        idle = false;
    }
}

void Chat::removeQueuedMessage(const QString &uuid) {
    if (front() && front()->live)
        front()->live->removeQueued(uuid);
}

QString Chat::continueHere() {
    Tab *source = front();
    if (!source || !source->isClaude() || !clientOf(source->program) || !openElsewhere(*source))
        return {};
    const QVariantMap row = m_store ? m_store->read(source->claudeId) : QVariantMap();
    QVariantMap copy{{"id", QUuid::createUuid().toString(QUuid::WithoutBraces)},
                     {"cwd", !row.value("cwd").toString().isEmpty() ? row.value("cwd") : QVariant(source->claudeCwd)},
                     {"open", false},
                     {"status", QString()},
                     {"transcriptPath", row.value("transcriptPath")}};
    const QString from = source->claudeId;
    const QString title = source->title, folder = source->folder;
    const Project project = source->request.project;
    const bool local = source->local;
    Tab &created = addTab({}, {}); // `source` is no longer valid
    startClaudeTab(created, copy);
    created.forkFrom = from;
    // Another chat task of the same project: its first message makes it.
    created.title = title;
    created.request.project = project;
    created.local = local;
    created.folder = folder;
    const QString key = created.key;
    // The copy starts from the history as it is now: the original keeps being written
    // by whoever has it open, and none of that belongs to the copy.
    if (created.follower)
        connect(created.follower, &ClaudeTranscriptFollower::loadedChanged, this, [this, key] {
            Tab *owner = tab(key);
            if (!owner || !owner->follower || !owner->follower->loaded() || owner->live)
                return;
            owner->follower->deleteLater();
            owner->follower = nullptr;
            if (activeKey() == key)
                refreshActive();
        });
    activateIndex(int(m_tabs.size()) - 1);
    return key;
}

void Chat::interruptActive() {
    if (!m_closeConfirm.isEmpty()) {
        dismissClose();
        return;
    }
    if (Tab *current = front(); current && claudeSlash().value("active").toBool()) {
        current->slashDismissed = current->draft; // Esc closes the `/` list, it does not stop the turn
        emit composerChanged();
        return;
    }
    if (front() && front()->isClaude() && front()->live)
        front()->live->interrupt();
}

void Chat::requestQuit() {
    if (const int running = claudeRunningCount(); running > 0) {
        m_closeKey.clear();
        m_closeConfirm = {{"kind", "app"}, {"title", QString()}, {"count", running}};
        emit closeConfirmChanged();
        return;
    }
    for (Tab &t : m_tabs)
        if (t.live)
            t.live->close();
    emit quitApproved();
}

void Chat::confirmClose() {
    const QString kind = m_closeConfirm.value("kind").toString();
    const QString key = m_closeKey;
    m_closeConfirm.clear();
    m_closeKey.clear();
    emit closeConfirmChanged();
    if (kind == "tab") {
        removeTab(key);
    } else if (kind == "app") {
        for (Tab &t : m_tabs) {
            if (t.local && m_reporter)
                m_reporter->closeOpenTurns(t.program, t.claudeId, "interrupted"); // kept, and sent at the next start if not now
            if (t.live)
                t.live->close();
        }
        emit quitApproved();
    }
}

void Chat::dismissClose() {
    if (m_closeConfirm.isEmpty())
        return;
    m_closeConfirm.clear();
    m_closeKey.clear();
    emit closeConfirmChanged();
}

// ---- Commands, model and effort (ticket 275) ----

QVariantMap Chat::claudeSlash() const {
    const QVariantMap off{{"active", false}, {"loading", false}, {"query", QString()}, {"index", 0}, {"items", QVariantList()}};
    const Tab *t = front();
    if (!t || !t->isClaude() || !claudeWritable(*t) || !t->setupProblem.isEmpty())
        return off;
    static const QRegularExpression slashWord("^/\\S*$");
    if (!slashWord.match(t->draft).hasMatch() || t->draft == t->slashDismissed)
        return off;
    const bool announced = t->live && t->live->announced();
    const QString query = t->draft.mid(1);
    const QVariantList items = announced ? ClaudeCommands::filter(t->live->commands(), query) : QVariantList();
    const bool loading = !announced && (t->preparing || (t->live && t->live->state() == "starting"));
    const bool active = announced ? !items.isEmpty() : loading;
    return {{"active", active},
            {"loading", loading},
            {"query", query},
            {"index", items.isEmpty() ? 0 : qBound(0, t->slashIndex, int(items.size()) - 1)},
            {"items", items}};
}

QVariantMap Chat::claudeModelInfo() const {
    QVariantMap out{{"announced", false}, {"models", QVariantList()}, {"model", QVariantMap{{"value", QString()}, {"name", QString()}}},
                    {"efforts", QStringList()}, {"effort", QString()}, {"restarting", false}};
    const Tab *t = front();
    if (!t || !t->isClaude() || !t->live)
        return out;
    const AgentSession *live = t->live;
    const QString current = live->modelValue();
    QVariantList models;
    QVariantMap model{{"value", current}, {"name", current == "default" ? QString() : current}};
    QStringList efforts;
    for (const QVariant &item : live->models()) {
        QVariantMap entry = item.toMap();
        const bool isCurrent = entry.value("value").toString() == current;
        entry.insert("current", isCurrent);
        if (isCurrent) {
            model = {{"value", current}, {"name", entry.value("name").toString()}};
            efforts = entry.value("efforts").toStringList();
        }
        models << entry;
    }
    out.insert("announced", live->announced());
    out.insert("models", models);
    out.insert("model", model);
    out.insert("efforts", efforts);
    out.insert("effort", live->effort());
    out.insert("restarting", live->restarting());
    return out;
}

void Chat::prepareClaude() {
    Tab *t = front();
    if (!t || !t->isClaude() || !clientOf(t->program) || !claudeWritable(*t) || t->preparing)
        return;
    if (t->live && (t->live->alive() || t->live->state() == "starting"))
        return;
    const QString key = t->key;
    const auto start = [this, key] {
        Tab *owner = tab(key);
        if (!owner)
            return;
        if (!claudeWritable(*owner)) { // opened elsewhere while `claude` was being checked
            emit composerChanged();
            refreshClaudeInfo();
            return;
        }
        if (AgentSession *live = ensureLive(*owner))
            live->prepare();
        emit composerChanged();
    };
    if (setupOf(t->program) == "ready") {
        start();
        return;
    }
    t->preparing = true;
    emit composerChanged();
    clientOf(t->program)->checkSetup([this, key, start](const AgentSetup &setup) {
        Tab *owner = tab(key);
        if (!owner)
            return;
        owner->preparing = false;
        if (noteSetup(*owner, setup)) {
            start();
            return;
        }
        emit composerChanged();
        refreshClaudeInfo();
    });
}

void Chat::slashMove(int delta) {
    Tab *t = front();
    const QVariantMap slash = claudeSlash();
    const int count = slash.value("items").toList().size();
    if (!t || count == 0)
        return;
    t->slashIndex = ((slash.value("index").toInt() + delta) % count + count) % count;
    emit composerChanged();
}

bool Chat::slashAccept(bool completeOnly) {
    const QVariantMap slash = claudeSlash();
    const QVariantList items = slash.value("items").toList();
    if (!slash.value("active").toBool() || items.isEmpty())
        return false;
    chooseClaudeCommand(items.at(slash.value("index").toInt()).toMap().value("label").toString(), completeOnly);
    return true;
}

void Chat::chooseClaudeCommand(const QString &label, bool completeOnly) {
    Tab *t = front();
    if (!t || !t->isClaude() || !t->live)
        return;
    QVariantMap entry;
    for (const QVariant &item : t->live->commands()) {
        const QVariantMap candidate = item.toMap();
        if (candidate.value("label").toString() == label || (entry.isEmpty() && candidate.value("name").toString() == label))
            entry = candidate;
    }
    if (entry.isEmpty())
        return;
    if (entry.value("kind").toString() == "command" && entry.value("name").toString() == "model"
        && entry.value("source").toString() == "builtin") {
        setDraft(QString());
        emit claudeModelPickerRequested();
        return;
    }
    const bool takesMore = entry.value("kind").toString() == "agent" || entry.value("hasArgument").toBool() || completeOnly;
    setDraft(entry.value("insert").toString() + (takesMore ? " " : ""));
    if (!takesMore)
        send();
}

bool Chat::interceptClaudeCommand(Tab &t, const QString &text) {
    if (!text.startsWith('/'))
        return false;
    const bool announced = t.live && t.live->announced();
    // What only works in the terminal never goes to the session (`/doctor` as text starts a long run).
    if (ClaudeCommands::isHiddenCommand(text, announced ? t.live->hiddenCommands() : ClaudeCommands::terminalOnly())) {
        t.sendError = "terminalOnly";
        emit composerChanged();
        return true;
    }
    static const QRegularExpression modelOrEffort("^/(model|effort)(?:\\s+(\\S+))?\\s*$");
    const QRegularExpressionMatch match = modelOrEffort.match(text);
    if (!announced || !match.hasMatch())
        return false;
    const QString command = match.captured(1);
    const QString argument = match.captured(2).toLower();
    const auto clear = [this, &t] {
        t.draft.clear();
        emit draftChanged();
        emit composerChanged();
    };
    if (command == "model") {
        if (argument.isEmpty()) {
            clear();
            emit claudeModelPickerRequested();
            return true;
        }
        for (const QVariant &item : t.live->models()) {
            const QVariantMap model = item.toMap();
            if (model.value("value").toString().toLower() == argument || model.value("resolvedModel").toString().toLower() == argument
                || model.value("name").toString().toLower() == argument) {
                const QString value = model.value("value").toString();
                clear();
                chooseClaudeModel(value);
                return true;
            }
        }
        return false; // a model the list does not name: the session decides
    }
    if (!argument.isEmpty() && claudeModelInfo().value("efforts").toStringList().contains(argument)) {
        clear();
        chooseClaudeEffort(argument);
        return true;
    }
    return false;
}

void Chat::chooseClaudeModel(const QString &value) {
    Tab *t = front();
    if (!t || !t->isClaude() || !claudeWritable(*t))
        return;
    t->sendError.clear();
    if (AgentSession *live = ensureLive(*t))
        live->setModel(value);
    emit composerChanged();
}

void Chat::chooseClaudeEffort(const QString &level) {
    Tab *t = front();
    if (!t || !t->isClaude() || !claudeWritable(*t))
        return;
    t->sendError.clear();
    if (AgentSession *live = ensureLive(*t))
        live->setEffort(level);
    emit composerChanged();
}


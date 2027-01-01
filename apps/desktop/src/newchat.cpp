#include "newchat.h"

#include <QFileInfo>
#include <QPointer>
#include <QUrl>

#include "chat.h"
#include "claudeopener.h"
#include "folderlinks.h"
#include "localmodels.h"
#include "modelpicker.h"
#include "session.h"
#include "workspace.h"

NewChat::NewChat(ApiClient *api, Session *session, Chat *chat, Workspace *workspace, QSettings *settings,
                 FolderLinks *folderLinks, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_chat(chat), m_workspace(workspace), m_settings(settings),
      m_folderLinks(folderLinks) {
    connect(m_workspace, &Workspace::newChatOpenChanged, this, [this] {
        if (m_workspace->newChatOpen()) {
            reset();
            load();
        } else {
            ++m_generation; // an answer still on its way is for a flow that is gone
            m_busy = false;
            m_model.clear();
        }
        emit openChanged();
    });
    // A link made, changed or removed (here, or in the project panel) shows on the rows at once.
    connect(m_folderLinks, &FolderLinks::changed, this, [this] {
        emit projectsChanged();
        emit stateChanged();
    });
}

bool NewChat::isOpen() const {
    return m_workspace->newChatOpen();
}

QVariantList NewChat::projects() const {
    QVariantList list;
    for (const Project &project : m_projects) {
        QVariantMap row = project.toVariant();
        const QString folder = m_folderLinks->folderOf(project.id);
        row.insert("linked", !folder.isEmpty());
        row.insert("folder", FolderLinks::shortened(folder));
        row.insert("missing", folderGone(project));
        list << row;
    }
    return list;
}

void NewChat::setName(const QString &name) {
    if (name == m_name)
        return;
    m_name = name;
    m_error.clear();
    emit stateChanged();
}

QString NewChat::folderShort() const {
    return FolderLinks::shortened(m_folder);
}

void NewChat::setFolderName(const QString &name) {
    if (name == m_folderName)
        return;
    m_folderName = name;
    m_error.clear();
    emit stateChanged();
}

QString NewChat::folderReusedName() const {
    const int index = fromFolder() ? indexOfName(m_folderName) : -1;
    return index >= 0 ? m_projects[index].name : QString();
}

QString NewChat::folderError() const {
    return fromFolder() ? m_folderLinks->error() : QString();
}

int NewChat::indexOfName(const QString &name) const {
    const QString wanted = name.trimmed();
    if (wanted.isEmpty())
        return -1;
    for (int i = 0; i < m_projects.size(); ++i)
        if (m_projects[i].name.compare(wanted, Qt::CaseInsensitive) == 0)
            return i;
    return -1;
}

QString NewChat::reusedName() const {
    const int index = creating() ? indexOfName(m_name) : -1;
    return index >= 0 ? m_projects[index].name : QString();
}

bool NewChat::canSubmit() const {
    if (m_busy || (m_loading && m_projects.isEmpty()))
        return false;
    if (fromFolder())
        return !m_folder.isEmpty() && !m_folderName.trimmed().isEmpty();
    if (creating())
        return !m_name.trimmed().isEmpty();
    return m_current < 0 || m_current >= m_projects.size() || !folderGone(m_projects[m_current]);
}

// A project linked to a folder is a chat on this computer: with the folder gone there is no chat until
// another one is chosen or the link is removed (a server chat does not take its place).
bool NewChat::folderGone(const Project &project) const {
    return !m_folderLinks->folderOf(project.id).isEmpty() && !m_folderLinks->folderExists(project.id);
}

QString NewChat::settingsKey() const {
    // One last project for each server and user: the ids of another account mean nothing here.
    return QStringLiteral("newChat/lastProject/") + m_session->accountKey();
}

void NewChat::reset() {
    ++m_generation;
    m_touched = false;
    m_name.clear();
    m_folder.clear();
    m_folderName.clear();
    m_folderLinks->clearError();
    m_error.clear();
    m_busy = false;
    m_current = m_projects.size(); // until the list arrives only the new project row is there to choose
    applyProjects(m_projects);
    emit stateChanged();
}

void NewChat::load() {
    m_loading = true;
    m_failed = false;
    emit projectsChanged();
    const quint64 generation = m_generation;
    QPointer<NewChat> self(this);
    m_api->listProjects([self, generation](const ApiReply<QList<Project>> &reply) {
        if (!self || generation != self->m_generation)
            return;
        self->m_loading = false;
        self->m_failed = !reply.ok();
        if (reply.ok())
            self->applyProjects(reply.value);
        emit self->projectsChanged();
        emit self->stateChanged();
    });
}

void NewChat::applyProjects(const QList<Project> &projects) {
    const bool wasCreating = creating();
    const bool wasFolder = fromFolder();
    m_projects = projects;
    if (m_touched) {
        m_current = wasFolder ? int(m_projects.size()) + 1
                              : wasCreating ? int(m_projects.size()) : qMin(m_current, int(m_projects.size()));
        return;
    }
    // The last project used; else the personal one; else the first.
    const QString last = m_settings ? m_settings->value(settingsKey()).toString() : QString();
    int chosen = -1, personal = -1;
    for (int i = 0; i < m_projects.size(); ++i) {
        if (!last.isEmpty() && m_projects[i].id == last)
            chosen = i;
        if (personal < 0 && m_projects[i].personal)
            personal = i;
    }
    m_current = chosen >= 0 ? chosen : personal >= 0 ? personal : 0;
}

void NewChat::show() {
    m_workspace->setNewChatOpen(true);
}

void NewChat::showWithModel(const QString &modelId) {
    show();
    if (!m_machineId.isEmpty())
        m_model = modelId;
    emit stateChanged();
}

QString NewChat::modelName() const {
    const LocalModel *model = LocalModels::find(m_model);
    return model ? model->name : m_model;
}

void NewChat::cancel() {
    m_workspace->setNewChatOpen(false);
}

void NewChat::select(int row) {
    row = qBound(0, row, int(m_projects.size()) + 1);
    m_touched = true;
    if (row == m_current && m_error.isEmpty())
        return;
    m_current = row;
    m_error.clear();
    m_folderLinks->clearError();
    emit stateChanged();
}

void NewChat::move(int delta) {
    select(m_current + delta);
}

void NewChat::setError(const QString &error) {
    m_busy = false;
    m_error = error;
    emit stateChanged();
}

// `folder` is the folder the chat was asked for (the folder row): it is linked to the project first.
// Else the chat takes the folder its project is already linked to, when that is still there.
void NewChat::finish(const Project &project, const QString &folder) {
    QString chatFolder;
    if (!folder.isEmpty()) {
        if (!m_folderLinks->link(project.id, folder)) {
            setError("folder");
            return;
        }
        chatFolder = folder;
    } else if (folderGone(project)) {
        // Its row has the warning and what to do about it.
        for (int i = 0; i < m_projects.size(); ++i)
            if (m_projects[i].id == project.id)
                m_current = i;
        m_touched = true;
        m_busy = false;
        emit stateChanged();
        return;
    } else if (m_folderLinks->folderExists(project.id)) {
        chatFolder = m_folderLinks->folderOf(project.id);
    }
    if (m_settings)
        m_settings->setValue(settingsKey(), project.id);
    m_busy = false;
    const QString model = m_model; // closing the dialog forgets it
    m_workspace->setNewChatOpen(false);
    if (!model.isEmpty()) {
        const QString key = m_chat->openNewChat(project, QString());
        m_chat->picker()->useModel(key, ModelRules::kMachineProviderPrefix + m_machineId, model);
        emit started(key);
        return;
    }
    // A project with a folder is a chat with the Claude Code of this computer, in that folder (ticket
    // 288): the session name, a new git worktree and the question about a folder it does not know come
    // next. Without a folder the chat goes to the server's routes, as before.
    if (!chatFolder.isEmpty() && m_opener && m_opener->openForProject(project, chatFolder))
        return;
    const QString key = m_chat->openNewChat(project, chatFolder);
    emit started(key);
}

bool NewChat::chooseFolder(const QString &pathOrUrl) {
    const QString path = m_folderLinks->resolve(pathOrUrl);
    if (path.isEmpty()) {
        emit stateChanged();
        return false;
    }
    m_folder = path;
    m_folderName = QFileInfo(path).fileName();
    m_error.clear();
    emit stateChanged();
    return true;
}

bool NewChat::linkRowFolder(const QString &pathOrUrl) {
    if (creating() || fromFolder() || m_current < 0 || m_current >= m_projects.size())
        return false;
    const bool linked = m_folderLinks->link(m_projects[m_current].id, pathOrUrl);
    emit stateChanged();
    return linked;
}

void NewChat::unlinkRowFolder() {
    if (creating() || fromFolder() || m_current < 0 || m_current >= m_projects.size())
        return;
    m_folderLinks->unlink(m_projects[m_current].id);
}

void NewChat::submit() {
    if (m_busy || (m_loading && m_projects.isEmpty()))
        return;
    if (!creating() && !fromFolder()) {
        finish(m_projects[m_current]);
        return;
    }
    if (fromFolder()) {
        if (m_folder.isEmpty())
            return;
        start(m_folderName.trimmed(), m_folder);
    } else {
        start(m_name.trimmed(), {});
    }
}

// The Project of this name (already one, whatever the case, or a new one), then the chat.
void NewChat::start(const QString &name, const QString &folder) {
    const qsizetype length = name.toUcs4().size(); // a character is one, whatever it takes to write
    if (length == 0) {
        setError("empty");
        return;
    }
    if (length > kMaxNameLength) {
        setError("tooLong");
        return;
    }
    // The name of a project of the user's is that project (the server would answer 409).
    if (const int existing = indexOfName(name); existing >= 0) {
        finish(m_projects[existing], folder);
        return;
    }
    m_busy = true;
    m_error.clear();
    emit stateChanged();
    const quint64 generation = m_generation;
    QPointer<NewChat> self(this);
    m_api->createProject(name, [self, generation, name, folder](const ApiReply<Project> &reply) {
        if (!self || generation != self->m_generation)
            return;
        if (reply.ok()) {
            self->m_projects << reply.value;
            // The folder row stays the chosen one (the new project is one past it now).
            if (!folder.isEmpty())
                self->m_current = int(self->m_projects.size()) + 1;
            emit self->projectsChanged();
            self->finish(reply.value, folder);
            return;
        }
        if (reply.error.kind == ApiError::Conflict) {
            // Our list was old: the project exists, read the list again and use it.
            self->m_api->listProjects([self, generation, name, folder](const ApiReply<QList<Project>> &list) {
                if (!self || generation != self->m_generation)
                    return;
                if (list.ok()) {
                    self->m_projects = list.value;
                    emit self->projectsChanged();
                    if (const int existing = self->indexOfName(name); existing >= 0) {
                        self->finish(self->m_projects[existing], folder);
                        return;
                    }
                }
                self->setError("unavailable");
            });
            return;
        }
        self->setError(reply.error.kind == ApiError::Invalid ? "invalid" : "unavailable");
    });
}

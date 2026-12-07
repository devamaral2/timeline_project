#include "newchat.h"

#include <QPointer>
#include <QUrl>

#include "chat.h"
#include "session.h"
#include "workspace.h"

NewChat::NewChat(ApiClient *api, Session *session, Chat *chat, Workspace *workspace, QSettings *settings,
                 QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_chat(chat), m_workspace(workspace), m_settings(settings) {
    connect(m_workspace, &Workspace::newChatOpenChanged, this, [this] {
        if (m_workspace->newChatOpen()) {
            reset();
            load();
        } else {
            ++m_generation; // an answer still on its way is for a flow that is gone
            m_busy = false;
        }
        emit openChanged();
    });
}

bool NewChat::isOpen() const {
    return m_workspace->newChatOpen();
}

QVariantList NewChat::projects() const {
    QVariantList list;
    for (const Project &project : m_projects)
        list << project.toVariant();
    return list;
}

void NewChat::setName(const QString &name) {
    if (name == m_name)
        return;
    m_name = name;
    m_error.clear();
    emit stateChanged();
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
    return creating() ? !m_name.trimmed().isEmpty() : true;
}

QString NewChat::settingsKey() const {
    // One last project for each server and user: the ids of another account mean nothing here.
    const QString who = m_session->baseUrl() + '|' + m_session->userId();
    return QStringLiteral("newChat/lastProject/") + QString::fromLatin1(QUrl::toPercentEncoding(who));
}

void NewChat::reset() {
    ++m_generation;
    m_touched = false;
    m_name.clear();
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
    m_projects = projects;
    if (m_touched) {
        m_current = wasCreating ? int(m_projects.size()) : qMin(m_current, int(m_projects.size()));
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

void NewChat::cancel() {
    m_workspace->setNewChatOpen(false);
}

void NewChat::select(int row) {
    row = qBound(0, row, int(m_projects.size()));
    m_touched = true;
    if (row == m_current && m_error.isEmpty())
        return;
    m_current = row;
    m_error.clear();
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

void NewChat::finish(const Project &project) {
    if (m_settings)
        m_settings->setValue(settingsKey(), project.id);
    m_busy = false;
    m_workspace->setNewChatOpen(false);
    const QString key = m_chat->openNewChat(project);
    emit started(key);
}

void NewChat::submit() {
    if (m_busy || (m_loading && m_projects.isEmpty()))
        return;
    if (!creating()) {
        finish(m_projects[m_current]);
        return;
    }
    const QString name = m_name.trimmed();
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
        finish(m_projects[existing]);
        return;
    }
    m_busy = true;
    m_error.clear();
    emit stateChanged();
    const quint64 generation = m_generation;
    QPointer<NewChat> self(this);
    m_api->createProject(name, [self, generation, name](const ApiReply<Project> &reply) {
        if (!self || generation != self->m_generation)
            return;
        if (reply.ok()) {
            self->m_projects << reply.value;
            emit self->projectsChanged();
            self->finish(reply.value);
            return;
        }
        if (reply.error.kind == ApiError::Conflict) {
            // Our list was old: the project exists, read the list again and use it.
            self->m_api->listProjects([self, generation, name](const ApiReply<QList<Project>> &list) {
                if (!self || generation != self->m_generation)
                    return;
                if (list.ok()) {
                    self->m_projects = list.value;
                    emit self->projectsChanged();
                    if (const int existing = self->indexOfName(name); existing >= 0) {
                        self->finish(self->m_projects[existing]);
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

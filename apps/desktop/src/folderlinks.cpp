#include "folderlinks.h"

#include <QDir>
#include <QFileInfo>

#include "claudeopener.h"
#include "session.h"
#include "workspace.h"

FolderLinks::FolderLinks(Session *session, Workspace *workspace, QSettings *settings, QObject *parent)
    : QObject(parent), m_session(session), m_workspace(workspace), m_settings(settings) {
    // The link belongs to a server and a user: another one signing in sees its own.
    connect(session, &Session::userChanged, this, [this] { emit changed(); });
    connect(session, &Session::baseUrlChanged, this, [this] { emit changed(); });
    connect(workspace, &Workspace::activeConversationChanged, this, [this] {
        m_error.clear();
        emit changed();
    });
}

void FolderLinks::setOpener(ClaudeOpener *opener) {
    m_opener = opener;
    if (m_opener)
        connect(m_opener, &ClaudeOpener::recentChanged, this, &FolderLinks::recentChanged);
    emit recentChanged();
}

QString FolderLinks::normalized(const QString &pathOrUrl) {
    return ClaudeOpener::normalizedPath(pathOrUrl);
}

QString FolderLinks::shortened(const QString &path) {
    const QString home = QDir::homePath();
    return path == home || path.startsWith(home + '/') ? "~" + path.mid(home.size()) : path;
}

QString FolderLinks::projectId() const {
    return m_workspace->activeProjectId();
}

QString FolderLinks::folderLabel() const {
    return QFileInfo(folder()).fileName();
}

QVariantList FolderLinks::recent() const {
    return m_opener ? m_opener->recent() : QVariantList();
}

QString FolderLinks::keyOf(const QString &projectId) const {
    return QStringLiteral("folderLinks/") + m_session->accountKey() + '/' + projectId;
}

bool FolderLinks::isFolder(const QString &path) const {
    return m_isFolder ? m_isFolder(path) : QFileInfo(path).isDir();
}

QString FolderLinks::folderOf(const QString &projectId) const {
    if (projectId.isEmpty() || !m_settings)
        return {};
    return m_settings->value(keyOf(projectId)).toString();
}

bool FolderLinks::folderExists(const QString &projectId) const {
    const QString path = folderOf(projectId);
    return !path.isEmpty() && isFolder(path);
}

QString FolderLinks::resolve(const QString &pathOrUrl) {
    const QString path = normalized(pathOrUrl);
    m_error.clear();
    if (path.isEmpty() || (m_isFolder ? !m_isFolder(path) : !QFileInfo::exists(path)))
        m_error = "notFound";
    else if (!isFolder(path))
        m_error = "notFolder";
    emit changed();
    return m_error.isEmpty() ? path : QString();
}

bool FolderLinks::link(const QString &projectId, const QString &pathOrUrl) {
    const QString path = resolve(pathOrUrl);
    if (path.isEmpty())
        return false;
    if (projectId.isEmpty() || !m_settings) {
        m_error = "notFound";
        emit changed();
        return false;
    }
    m_settings->setValue(keyOf(projectId), path);
    m_settings->sync();
    emit changed();
    return true;
}

void FolderLinks::unlink(const QString &projectId) {
    if (projectId.isEmpty() || !m_settings)
        return;
    m_settings->remove(keyOf(projectId));
    m_settings->sync();
    m_error.clear();
    emit changed();
}

void FolderLinks::clearError() {
    if (m_error.isEmpty())
        return;
    m_error.clear();
    emit changed();
}

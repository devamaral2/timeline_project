#include "claudeopener.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QUrl>

#include "chat.h"
#include "claudesessions.h"
#include "workspace.h"

namespace {

constexpr auto kConfirmedKey = "claude/confirmedFolders";

QString clean(const QString &path) {
    QString out = QDir::cleanPath(path);
    while (out.size() > 1 && out.endsWith('/'))
        out.chop(1);
    return out;
}

} // namespace

ClaudeOpener::ClaudeOpener(const QString &claudeJson, ClaudeSessions *sessions, Chat *chat, Workspace *workspace,
                           QSettings *settings, QObject *parent)
    : QObject(parent), m_claudeJson(claudeJson), m_sessions(sessions), m_chat(chat), m_workspace(workspace),
      m_settings(settings) {
    connect(m_workspace, &Workspace::openFolderOpenChanged, this, [this] {
        if (m_workspace->openFolderOpen())
            reset();
        emit openChanged();
    });
    if (m_sessions)
        connect(m_sessions, &ClaudeSessions::rowsChanged, this, &ClaudeOpener::recentChanged);
}

QString ClaudeOpener::claudeJsonPath() {
    const QString configured = qEnvironmentVariable("CLAUDE_CONFIG_DIR");
    return configured.isEmpty() ? QDir::homePath() + "/.claude.json" : configured + "/.claude.json";
}

bool ClaudeOpener::isGitFolder(const QString &folder) {
    QDir dir(clean(folder));
    for (int depth = 0; depth < 64; ++depth) {
        if (QFileInfo::exists(dir.filePath(".git")))
            return true;
        if (!dir.cdUp())
            return false;
    }
    return false;
}

bool ClaudeOpener::trustedInClaudeJson(const QString &claudeJson, const QString &folder) {
    QFile file(claudeJson);
    if (!file.open(QIODevice::ReadOnly))
        return false;
    // Only `projects` is looked at; whatever else the file holds (the account, ids) is dropped at once.
    const QJsonObject projects = QJsonDocument::fromJson(file.readAll()).object().value("projects").toObject();
    // The exact folder only: whether the CLI inherits trust from a parent is not verified, so a
    // folder below a trusted one is asked about like any other.
    return projects.value(clean(folder)).toObject().value("hasTrustDialogAccepted").toBool();
}

QString ClaudeOpener::worktreeNameFor(const QString &sessionName) {
    QString out;
    for (const QChar ch : sessionName.trimmed().toLower()) {
        if (ch.unicode() < 128 && (ch.isLetterOrNumber()))
            out += ch;
        else if (!out.isEmpty() && !out.endsWith('-'))
            out += '-';
    }
    while (out.endsWith('-'))
        out.chop(1);
    return out.left(40);
}

QString ClaudeOpener::normalizedPath(const QString &input) {
    QString text = input.trimmed();
    if (text.isEmpty())
        return {};
    if (text.startsWith("file:"))
        text = QUrl(text).toLocalFile();
    else if (text == "~" || text.startsWith("~/"))
        text = QDir::homePath() + text.mid(1);
    if (text.isEmpty())
        return {};
    return clean(QFileInfo(text).absoluteFilePath());
}

bool ClaudeOpener::isOpen() const {
    return m_workspace->openFolderOpen();
}

QVariantList ClaudeOpener::recent() const {
    QVariantList out;
    if (!m_sessions)
        return out;
    for (const QString &path : m_sessions->recentFolders()) {
        if (m_isFolder ? !m_isFolder(path) : !QFileInfo(path).isDir())
            continue;
        QString shortPath = path;
        if (const QString home = QDir::homePath(); shortPath == home || shortPath.startsWith(home + '/'))
            shortPath = "~" + shortPath.mid(home.size());
        out << QVariantMap{{"path", path}, {"label", QFileInfo(path).fileName()}, {"shortPath", shortPath}};
        if (out.size() >= kRecentShown)
            break;
    }
    return out;
}

QString ClaudeOpener::folderLabel() const {
    return m_folder.isEmpty() ? QString() : QFileInfo(m_folder).fileName();
}

QString ClaudeOpener::shortFolder() const {
    const QString home = QDir::homePath();
    if (m_folder == home || m_folder.startsWith(home + '/'))
        return "~" + m_folder.mid(home.size());
    return m_folder;
}

void ClaudeOpener::setName(const QString &name) {
    if (name == m_name)
        return;
    m_name = name;
    emit stateChanged();
}

void ClaudeOpener::setUseWorktree(bool value) {
    if (value == m_useWorktree)
        return;
    m_useWorktree = value && m_isGit;
    emit stateChanged();
}

void ClaudeOpener::reset() {
    m_step = "choose";
    m_folder.clear();
    m_error.clear();
    m_name.clear();
    m_isGit = false;
    m_known = false;
    m_useWorktree = false;
    m_project = {};
    emit stateChanged();
    emit recentChanged();
}

bool ClaudeOpener::openForProject(const Project &project, const QString &folder) {
    const QString path = normalizedPath(folder);
    const QFileInfo info(path);
    if (path.isEmpty() || (m_isFolder ? !m_isFolder(path) : !info.isDir()))
        return false;
    m_workspace->setOpenFolderOpen(true); // starts the flow over when it opens
    reset();
    m_project = project;
    return choose(path);
}

void ClaudeOpener::show() {
    m_workspace->setOpenFolderOpen(!m_workspace->openFolderOpen());
}

void ClaudeOpener::cancel() {
    m_workspace->setOpenFolderOpen(false);
}

QStringList ClaudeOpener::confirmedFolders() const {
    return m_settings ? m_settings->value(kConfirmedKey).toStringList() : QStringList();
}

bool ClaudeOpener::choose(const QString &pathOrUrl) {
    const QString path = normalizedPath(pathOrUrl);
    m_error.clear();
    if (path.isEmpty()) {
        emit stateChanged();
        return false;
    }
    const QFileInfo info(path);
    if (m_isFolder) {
        if (!m_isFolder(path))
            m_error = "notFound";
    } else if (!info.exists()) {
        m_error = "notFound";
    } else if (!info.isDir()) {
        m_error = "notFolder";
    }
    if (!m_error.isEmpty()) {
        emit stateChanged();
        return false;
    }
    m_folder = path;
    m_isGit = m_gitProbe ? m_gitProbe(path) : isGitFolder(path);
    m_useWorktree = false;
    m_known = confirmedFolders().contains(path) || trustedInClaudeJson(m_claudeJson, path);
    m_step = "options";
    emit stateChanged();
    return true;
}

void ClaudeOpener::back() {
    if (m_step == "confirm")
        m_step = "options";
    else if (m_step == "options" && m_project.id.isEmpty())
        m_step = "choose"; // the folder of a project's chat is not chosen here
    emit stateChanged();
}

void ClaudeOpener::submit() {
    if (m_step != "options" || m_folder.isEmpty())
        return;
    if (m_known) {
        start();
        return;
    }
    m_step = "confirm";
    emit stateChanged();
}

void ClaudeOpener::confirm() {
    if (m_step != "confirm" || m_folder.isEmpty())
        return;
    if (m_settings) {
        QStringList folders = confirmedFolders();
        if (!folders.contains(m_folder))
            folders << m_folder;
        m_settings->setValue(kConfirmedKey, folders);
    }
    start();
}

void ClaudeOpener::start() {
    const QString folder = m_folder;
    const QString name = m_name.trimmed();
    const bool worktree = m_useWorktree && m_isGit;
    const Project project = m_project;
    m_workspace->setOpenFolderOpen(false);
    const QString worktreeName = worktree ? worktreeNameFor(name) : QString();
    const QString key = project.id.isEmpty() ? m_chat->openNewClaudeSession(folder, name, worktree, worktreeName)
                                             : m_chat->openNewLocalChat(project, folder, name, worktree, worktreeName);
    emit started(key);
}

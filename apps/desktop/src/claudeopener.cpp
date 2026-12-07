#include "claudeopener.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QUrl>

#include "chat.h"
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

ClaudeOpener::ClaudeOpener(const QString &claudeJson, Chat *chat, Workspace *workspace, QSettings *settings,
                           QObject *parent)
    : QObject(parent), m_claudeJson(claudeJson), m_chat(chat), m_workspace(workspace), m_settings(settings) {
    connect(m_workspace, &Workspace::openFolderOpenChanged, this, &ClaudeOpener::openChanged);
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
    m_step = "options";
    m_folder.clear();
    m_name.clear();
    m_isGit = false;
    m_known = false;
    m_useWorktree = false;
    m_project = {};
    emit stateChanged();
}

bool ClaudeOpener::openForProject(const Project &project, const QString &folder) {
    const QString path = normalizedPath(folder);
    if (path.isEmpty() || (m_isFolder ? !m_isFolder(path) : !QFileInfo(path).isDir()))
        return false;
    reset();
    m_project = project;
    m_folder = path;
    m_isGit = m_gitProbe ? m_gitProbe(path) : isGitFolder(path);
    m_known = confirmedFolders().contains(path) || trustedInClaudeJson(m_claudeJson, path);
    emit stateChanged();
    m_workspace->setOpenFolderOpen(true);
    return true;
}

void ClaudeOpener::cancel() {
    m_workspace->setOpenFolderOpen(false);
}

QStringList ClaudeOpener::confirmedFolders() const {
    return m_settings ? m_settings->value(kConfirmedKey).toStringList() : QStringList();
}

void ClaudeOpener::back() {
    m_step = "options";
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
    emit started(m_chat->openNewLocalChat(project, folder, name, worktree, worktree ? worktreeNameFor(name) : QString()));
}

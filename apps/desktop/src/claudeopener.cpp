#include "claudeopener.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QUrl>

#include "agentprograms.h"
#include "chat.h"
#include "folderlinks.h"
#include "workspace.h"

namespace {

constexpr auto kConfirmedKey = "claude/confirmedFolders";

// The program a project's last chat used (kept by the project, in this app's own settings).
QString lastProgramKey(const QString &projectId) {
    return QStringLiteral("agent/lastProgram/") + projectId;
}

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

QVariantList ClaudeOpener::programs() const {
    return m_chat->availablePrograms();
}

bool ClaudeOpener::programStartOptions() const {
    const AgentProgram *row = AgentPrograms::find(m_program);
    return row && row->startOptions;
}

void ClaudeOpener::setProgram(const QString &program) {
    if (program == m_program)
        return;
    bool offered = false;
    for (const QVariant &item : programs())
        offered = offered || item.toMap().value("id").toString() == program;
    if (!offered)
        return;
    m_program = program;
    if (!programStartOptions()) {
        m_name.clear();
        m_useWorktree = false;
    }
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
    m_program = AgentPrograms::defaultId();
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
    chooseLastProgram();
    emit stateChanged();
    m_workspace->setOpenFolderOpen(true);
    return true;
}

// The program this project used last, when this computer still has it.
void ClaudeOpener::chooseLastProgram() {
    if (!m_settings)
        return;
    const QString last = m_settings->value(lastProgramKey(m_project.id)).toString();
    for (const QVariant &item : programs())
        if (!last.isEmpty() && item.toMap().value("id").toString() == last)
            m_program = last;
}

bool ClaudeOpener::openForActiveProject() {
    const QString id = m_workspace->activeProjectId();
    if (!m_folderLinks || !m_folderLinks->folderExists(id))
        return false;
    return openForProject({id, m_workspace->activeProjectName(), m_workspace->activeProjectPersonal(),
                           m_workspace->activeProjectGlyph(), m_workspace->activeProjectHue()},
                          m_folderLinks->folderOf(id));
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
    if (m_step != "options")
        return;
    // The question about an unknown folder is Claude Code's own (its trust dialog is skipped in print mode); another program
    // asks nothing here: what it may do is decided by the permission cards.
    if (m_known || !programStartOptions()) {
        start();
        return;
    }
    m_step = "confirm";
    emit stateChanged();
}

void ClaudeOpener::confirm() {
    if (m_step != "confirm")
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
    const bool worktree = m_useWorktree && m_isGit && programStartOptions();
    const Project project = m_project;
    const QString program = m_program;
    if (m_settings && !project.id.isEmpty())
        m_settings->setValue(lastProgramKey(project.id), program);
    m_workspace->setOpenFolderOpen(false);
    emit started(m_chat->openNewLocalChat(project, folder, program, name, worktree, worktree ? worktreeNameFor(name) : QString()));
}

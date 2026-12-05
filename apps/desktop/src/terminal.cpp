#include "terminal.h"

#include <QGuiApplication>
#include <QRegularExpression>

#include "workspace.h"
#include "worktree.h"

Terminal::Terminal(LocalRunner *runner, Worktree *worktree, Workspace *workspace, QObject *parent)
    : QAbstractListModel(parent), m_runner(runner), m_worktree(worktree) {
    if (m_worktree) {
        connect(m_worktree, &Worktree::availableChanged, this, &Terminal::syncCwd);
        connect(m_worktree, &Worktree::worktreeChanged, this, &Terminal::syncCwd);
        syncCwd();
    }
    // The panel closing (another tool, or none) ends what is running in it.
    if (workspace)
        connect(workspace, &Workspace::drawerToolChanged, this, [this, workspace] {
            if (workspace->drawerTool() != "terminal")
                stop();
        });
    // A running command keeps the app alive (the runner holds an event loop
    // locker), so closing the window or quitting must end it first.
    if (qGuiApp) {
        connect(qGuiApp, &QGuiApplication::lastWindowClosed, this, &Terminal::stop);
        connect(qGuiApp, &QCoreApplication::aboutToQuit, this, &Terminal::stop);
    }
}

Terminal::~Terminal() {
    if (m_process) {
        m_process->disconnect(this);
        m_process->kill();
    }
}

void Terminal::syncCwd() {
    setCwd(m_worktree->available() ? m_worktree->path() : QString());
}

void Terminal::setCwd(const QString &path) {
    if (path == m_cwd)
        return;
    // Another folder is another session: nothing keeps running from the old one,
    // and its end is not reported in the new transcript.
    if (m_process) {
        m_process->disconnect(this);
        m_process->kill();
        m_process.clear();
        m_stopRequested = false;
        emit runningChanged();
    }
    m_cwd = path;
    clear();
    m_historyIndex = int(m_history.size());
    emit cwdChanged();
}

QHash<int, QByteArray> Terminal::roleNames() const {
    return {{TextRole, "lineText"}, {KindRole, "kind"}, {CodeRole, "code"}};
}

int Terminal::rowCount(const QModelIndex &parent) const {
    return parent.isValid() ? 0 : int(m_lines.size());
}

QVariant Terminal::data(const QModelIndex &index, int role) const {
    if (!index.isValid() || index.row() < 0 || index.row() >= m_lines.size())
        return {};
    const Line &line = m_lines.at(index.row());
    switch (role) {
    case TextRole:
        return line.text;
    case KindRole:
        return line.kind;
    case CodeRole:
        return line.code;
    }
    return {};
}

// ---- running ----

bool Terminal::submit(const QString &line) {
    if (running()) {
        if (m_stopRequested)
            return false;
        m_process->write((line + "\n").toUtf8());
        closeOpenLine();
        append("in", line);
        return true;
    }
    const QString command = line.trimmed();
    if (command == "clear") {
        clear();
        return true;
    }
    return run(command);
}

bool Terminal::run(const QString &command) {
    const QString trimmed = command.trimmed();
    if (trimmed.isEmpty() || m_cwd.isEmpty() || running())
        return false;
    if (m_history.isEmpty() || m_history.last() != trimmed) {
        m_history << trimmed;
        while (m_history.size() > kMaxHistory)
            m_history.removeFirst();
    }
    m_historyIndex = int(m_history.size());
    m_draft.clear();

    closeOpenLine();
    append("cmd", trimmed);
    m_command = trimmed;
    m_stopRequested = false;
    m_carry[0].clear();
    m_carry[1].clear();
    RunningProcess *process = m_runner->start("bash", {"-lc", trimmed}, m_cwd);
    m_process = process;
    connect(process, &RunningProcess::output, this, &Terminal::output);
    connect(process, &RunningProcess::finished, this, &Terminal::ended);
    emit runningChanged();
    return true;
}

void Terminal::stop() {
    if (!m_process || m_stopRequested)
        return;
    m_stopRequested = true;
    emit runningChanged();
    m_process->kill();
}

void Terminal::ended(int exitCode, const QString &error) {
    // The runner deletes the process after this signal; the pointer goes null.
    closeOpenLine();
    const bool stopped = m_stopRequested;
    m_stopRequested = false;
    m_process.clear();
    if (stopped)
        append("stopped", {});
    else if (exitCode == -1 && !error.isEmpty())
        append("error", error);
    else
        append("exit", QString::number(exitCode), exitCode);
    emit runningChanged();
}

void Terminal::clear() {
    if (m_lines.isEmpty())
        return;
    beginResetModel();
    m_lines.clear();
    endResetModel();
    closeOpenLine();
}

QString Terminal::historyUp(const QString &draft) {
    if (m_history.isEmpty())
        return draft;
    if (m_historyIndex >= m_history.size())
        m_draft = draft;
    if (m_historyIndex > 0)
        --m_historyIndex;
    return m_history.at(m_historyIndex);
}

QString Terminal::historyDown() {
    if (m_historyIndex >= m_history.size())
        return m_draft;
    ++m_historyIndex;
    return m_historyIndex >= m_history.size() ? m_draft : m_history.at(m_historyIndex);
}

// ---- the transcript ----

QString Terminal::stripEscapes(const QString &text) {
    // CSI (colours, cursor), OSC (titles) and lone two-character escapes.
    static const QRegularExpression escapes(
        "\x1b\\[[0-9;?]*[ -/]*[@-~]|\x1b\\][^\x07\x1b]*(?:\x07|\x1b\\\\)|\x1b[@-Z\\\\-_]");
    QString out = text;
    out.remove(escapes);
    return out;
}

void Terminal::append(const QString &kind, const QString &text, int code) {
    const int row = int(m_lines.size());
    beginInsertRows({}, row, row);
    m_lines.append({text, kind, code});
    endInsertRows();
    trim();
}

void Terminal::setLast(const QString &text) {
    const int row = int(m_lines.size()) - 1;
    m_lines[row].text = text;
    emit dataChanged(index(row), index(row), {TextRole});
}

void Terminal::trim() {
    if (m_lines.size() <= kMaxLines)
        return;
    const int drop = int(m_lines.size()) - kMaxLines + kMaxLines / 10;
    beginRemoveRows({}, 0, drop - 1);
    m_lines.erase(m_lines.begin(), m_lines.begin() + drop);
    endRemoveRows();
}

void Terminal::output(const QString &chunk, bool isError) {
    const QString kind = isError ? "err" : "out";
    QString text = m_carry[isError] + chunk;
    m_carry[isError].clear();
    text = stripEscapes(text);
    // An escape sequence cut by the end of the chunk waits for the next one.
    if (const qsizetype cut = text.lastIndexOf(QChar(0x1b)); cut >= 0 && text.size() - cut < 64) {
        m_carry[isError] = text.mid(cut);
        text.truncate(cut);
    }
    text.replace("\r\n", "\n");

    const QStringList pieces = text.split('\n');
    for (int i = 0; i < pieces.size(); ++i) {
        QString piece = pieces.at(i);
        const bool last = i == pieces.size() - 1;
        // A carriage return rewrites the line (progress bars): keep what follows it.
        bool rewrite = false;
        if (const qsizetype cr = piece.lastIndexOf('\r'); cr >= 0) {
            rewrite = true;
            piece = piece.mid(cr + 1);
        }
        const bool open = !m_openKind.isEmpty() && m_openKind == kind && !m_lines.isEmpty();
        if (last && piece.isEmpty() && !rewrite)
            break;
        if (open) {
            setLast(rewrite ? piece : m_lines.last().text + piece);
        } else {
            append(kind, piece);
        }
        m_openKind = last ? kind : QString();
    }
}

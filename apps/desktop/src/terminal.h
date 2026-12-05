#pragma once

#include <QAbstractListModel>
#include <QList>
#include <QPointer>
#include <QString>
#include <QStringList>

#include "localrunner.h"

class Worktree;
class Workspace;

// A small console rooted at the worktree in front: one command at a time, each
// run as `bash -lc <command>` through LocalRunner::start() so its output
// arrives live, standard error apart from standard output. A running command is
// stopped by stop() (Ctrl+C or the panel's button), when the panel closes
// (the tool is no longer "terminal"), when the worktree changes, when the last
// window closes and when the app quits, so nothing is left running behind it.
// The transcript and the history live here, so they survive closing the panel.
//
// The transcript is a list model of lines: `kind` is "cmd" (the line typed),
// "out", "err", "in" (what the user typed into a running command), "exit"
// (`code` is the exit code), "stopped" or "error" (text says why). The text
// shown for the last three is built in QML, so a language switch applies.
class Terminal : public QAbstractListModel {
    Q_OBJECT
    // The folder commands run in: the worktree's, "" without one.
    Q_PROPERTY(QString cwd READ cwd NOTIFY cwdChanged)
    Q_PROPERTY(bool available READ available NOTIFY cwdChanged)
    Q_PROPERTY(bool running READ running NOTIFY runningChanged)
    // stop() was asked and the program has not ended yet.
    Q_PROPERTY(bool stopping READ stopping NOTIFY runningChanged)
    // The command running now (or the last one run).
    Q_PROPERTY(QString command READ command NOTIFY runningChanged)

public:
    static constexpr int kMaxLines = 5000;
    static constexpr int kMaxHistory = 200;

    enum Role { TextRole = Qt::UserRole + 1, KindRole, CodeRole };
    Q_ENUM(Role)

    // Both `worktree` and `workspace` may be null (tests that only run commands
    // use setCwd).
    Terminal(LocalRunner *runner, Worktree *worktree, Workspace *workspace, QObject *parent = nullptr);
    ~Terminal() override;

    // Sets the folder by hand (the worktree does it otherwise).
    void setCwd(const QString &path);

    QString cwd() const { return m_cwd; }
    bool available() const { return !m_cwd.isEmpty(); }
    bool running() const { return !m_process.isNull(); }
    bool stopping() const { return running() && m_stopRequested; }
    QString command() const { return m_command; }

    // Enter in the input: a line for a running command's standard input, a new
    // command otherwise. "clear" empties the transcript. False when nothing was done.
    Q_INVOKABLE bool submit(const QString &line);
    // Starts `command` in cwd. False when it is empty, nothing runs in a folder
    // or another command is running.
    Q_INVOKABLE bool run(const QString &command);
    // Ctrl+C: asks the running command (and what it started) to end.
    Q_INVOKABLE void stop();
    Q_INVOKABLE void clear();
    // Up / Down in the input: the previous / next command typed. `draft` is
    // what is in the field now; Down past the newest gives it back.
    Q_INVOKABLE QString historyUp(const QString &draft);
    Q_INVOKABLE QString historyDown();
    QStringList history() const { return m_history; }

    int rowCount(const QModelIndex &parent = {}) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

signals:
    void cwdChanged();
    void runningChanged();

private:
    struct Line {
        QString text;
        QString kind;
        int code = 0;
    };

    void syncCwd();
    void output(const QString &chunk, bool isError);
    void ended(int exitCode, const QString &error);
    void append(const QString &kind, const QString &text, int code = 0);
    void setLast(const QString &text);
    void closeOpenLine() { m_openKind.clear(); }
    void trim();
    static QString stripEscapes(const QString &text);

    LocalRunner *m_runner;
    Worktree *m_worktree;
    QString m_cwd;
    QList<Line> m_lines;
    QPointer<RunningProcess> m_process;
    QString m_command;
    bool m_stopRequested = false;
    // The kind of the last line while it has not ended with a newline.
    QString m_openKind;
    // A cut escape sequence at the end of a chunk, per stream.
    QString m_carry[2];
    QStringList m_history;
    int m_historyIndex = 0;
    QString m_draft;
};

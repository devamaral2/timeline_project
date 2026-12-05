#pragma once

#include <QHash>
#include <QList>
#include <QMap>
#include <QSet>
#include <QTimer>

#include "localrunner.h"

// A streaming program that does what the test tells it to.
class FakeRunningProcess : public RunningProcess {
    Q_OBJECT

public:
    using RunningProcess::RunningProcess;
    void write(const QByteArray &data) override { written += data; }
    void kill() override { killed = true; }
    // What the test plays back.
    void emitOutput(const QString &chunk, bool isError = false) { emit output(chunk, isError); }
    void finish(int exitCode, const QString &error = {}) { emit finished(exitCode, error); }

    QByteArray written;
    bool killed = false;
};

// A LocalRunner with no computer behind it, for the offscreen tests and
// `--demo`. Give it answers (a command's result, files, folders), then read
// what was asked with calls(). Replies arrive later from the event loop, like
// the real runner's, and can be held back to see a "loading" state.
class FakeLocalRunner : public LocalRunner {
    Q_OBJECT

public:
    using Handler = std::function<ProcessResult(const QString &program, const QStringList &args, const QString &workDir)>;

    explicit FakeLocalRunner(QObject *parent = nullptr) : LocalRunner(parent) {}

    // ---- Seeding ----

    // The result of `program args...` joined by spaces, wherever it runs.
    void setResult(const QString &command, const ProcessResult &result) { m_results.insert(command, result); }
    // Consulted when no exact command matches (it may look at workDir).
    // Without an answer, a command fails with exit code 127.
    void setHandler(Handler handler) { m_handler = std::move(handler); }
    // A text file (it exists), and a folder with its entries (it exists).
    void setFile(const QString &path, const QString &text) { m_files.insert(path, text); }
    void setDir(const QString &path, const QList<DirEntry> &entries) { m_dirs.insert(path, entries); }
    // A path that exists without being a file or folder given above.
    void setExists(const QString &path) { m_paths.insert(path); }
    void removePath(const QString &path);

    // ---- Control ----

    void holdReplies(bool hold);
    int heldCount() const { return int(m_held.size()); }

    struct Call {
        QString kind; // "run" | "start" | "readText" | "listDir" | "exists"
        QString program; // the command line for run/start, the path otherwise
        QString workDir;
    };
    const QList<Call> &calls() const { return m_calls; }
    // Calls whose command line (or path) starts with `prefix`.
    int callCount(const QString &kind, const QString &prefix = {}) const;
    // The streaming programs started, oldest first.
    const QList<FakeRunningProcess *> &processes() const { return m_processes; }

    // ---- LocalRunner ----

    void run(const QString &program, const QStringList &args, const QString &workDir,
             std::function<void(const ProcessResult &)> done, int timeoutMs = 30000) override;
    RunningProcess *start(const QString &program, const QStringList &args, const QString &workDir) override;
    void readText(const QString &path, qint64 maxBytes, Part part, std::function<void(const TextRead &)> done) override;
    void listDir(const QString &path, std::function<void(const DirListing &)> done) override;
    void exists(const QString &path, std::function<void(bool)> done) override;

private:
    void deliver(std::function<void()> reply);
    bool has(const QString &path) const;

    QHash<QString, ProcessResult> m_results;
    Handler m_handler;
    QMap<QString, QString> m_files;
    QMap<QString, QList<DirEntry>> m_dirs;
    QSet<QString> m_paths;
    QList<Call> m_calls;
    QList<FakeRunningProcess *> m_processes;
    bool m_hold = false;
    QList<std::function<void()>> m_held;
};

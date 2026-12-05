#pragma once

#include <QList>
#include <QObject>
#include <QString>
#include <QStringList>
#include <functional>

// What a program run on this computer gave back.
struct ProcessResult {
    // False when the program could not be started at all (not installed, bad
    // directory); exitCode is -1 then and `error` says why.
    bool started = true;
    bool timedOut = false;
    int exitCode = -1;
    QString out;
    QString err;
    QString error;

    bool ok() const { return started && !timedOut && exitCode == 0; }
};

struct TextRead {
    bool ok = false;
    QString text;
    // The file was longer than the limit; `text` is the part asked for.
    bool truncated = false;
    QString error;
};

struct DirEntry {
    QString name;
    bool isDir = false;
    bool isSymlink = false;
    qint64 size = 0;
};

struct DirListing {
    bool ok = false;
    QList<DirEntry> entries; // folders first, then files, each by name
    QString error;
};

// A program that keeps running and talks as it goes (a terminal command, a
// log follower). Made by LocalRunner::start(); the runner owns it and deletes
// it once `finished` has been delivered, so do not keep the pointer after that.
class RunningProcess : public QObject {
    Q_OBJECT

public:
    using QObject::QObject;
    // Standard output or error as it arrives, in order.
    Q_SIGNAL void output(const QString &chunk, bool isError);
    // exitCode is -1 when the program crashed, was killed or never started
    // (then `error` is not empty).
    Q_SIGNAL void finished(int exitCode, const QString &error);

    virtual void write(const QByteArray &data) = 0;
    virtual void kill() = 0;
};

// Everything the app does on the local computer, behind one interface so tests
// and `--demo` never touch git, the disk or a process. Every call is async: it
// returns at once and `done` runs later from the event loop, on the GUI thread
// (never inside the call). The real implementation (ProcessRunner) keeps all
// work off the GUI thread; FakeLocalRunner answers from canned data.
//
// Ticket 265 uses it for git and the environment checks; ticket 266 reuses it
// for the file tree (listDir, readText) and the terminal (start).
class LocalRunner : public QObject {
    Q_OBJECT

public:
    using QObject::QObject;

    // Runs `program args` in `workDir` (empty: the app's) and collects it all.
    // Killed after `timeoutMs` (0: never).
    virtual void run(const QString &program, const QStringList &args, const QString &workDir,
                     std::function<void(const ProcessResult &)> done, int timeoutMs = 30000) = 0;
    // Starts a program and streams it. Null never; a program that cannot
    // start ends with `finished(-1, reason)`.
    virtual RunningProcess *start(const QString &program, const QStringList &args, const QString &workDir) = 0;

    enum class Part { Head, Tail };
    // At most `maxBytes` of a text file, decoded as UTF-8 (bad bytes become
    // U+FFFD): the first bytes (Head) or the last ones (Tail, for logs).
    virtual void readText(const QString &path, qint64 maxBytes, Part part, std::function<void(const TextRead &)> done) = 0;
    virtual void listDir(const QString &path, std::function<void(const DirListing &)> done) = 0;
    virtual void exists(const QString &path, std::function<void(bool)> done) = 0;
};

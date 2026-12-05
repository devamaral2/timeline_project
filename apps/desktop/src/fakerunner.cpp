#include "fakerunner.h"

#include <QPointer>
#include <QSet>

void FakeLocalRunner::removePath(const QString &path) {
    m_files.remove(path);
    m_dirs.remove(path);
    m_paths.remove(path);
}

void FakeLocalRunner::holdReplies(bool hold) {
    m_hold = hold;
    if (hold)
        return;
    const auto held = std::exchange(m_held, {});
    for (const auto &reply : held)
        deliver(reply);
}

int FakeLocalRunner::callCount(const QString &kind, const QString &prefix) const {
    int count = 0;
    for (const Call &call : m_calls)
        if (call.kind == kind && call.program.startsWith(prefix))
            ++count;
    return count;
}

void FakeLocalRunner::deliver(std::function<void()> reply) {
    if (m_hold) {
        m_held << std::move(reply);
        return;
    }
    QTimer::singleShot(0, this, std::move(reply));
}

bool FakeLocalRunner::has(const QString &path) const {
    return m_files.contains(path) || m_dirs.contains(path) || m_paths.contains(path);
}

void FakeLocalRunner::run(const QString &program, const QStringList &args, const QString &workDir,
                          std::function<void(const ProcessResult &)> done, int) {
    const QString command = (QStringList{program} + args).join(' ');
    m_calls << Call{"run", command, workDir};
    ProcessResult result;
    if (m_results.contains(command)) {
        result = m_results.value(command);
    } else if (m_handler) {
        result = m_handler(program, args, workDir);
    } else {
        result.exitCode = 127;
        result.err = "no canned answer for: " + command;
    }
    deliver([done = std::move(done), result] { done(result); });
}

RunningProcess *FakeLocalRunner::start(const QString &program, const QStringList &args, const QString &workDir) {
    m_calls << Call{"start", (QStringList{program} + args).join(' '), workDir};
    auto *process = new FakeRunningProcess(this);
    m_processes << process;
    connect(process, &FakeRunningProcess::finished, process, &QObject::deleteLater);
    connect(process, &QObject::destroyed, this, [this, process] { m_processes.removeOne(process); });
    return process;
}

void FakeLocalRunner::readText(const QString &path, qint64 maxBytes, Part part, std::function<void(const TextRead &)> done) {
    m_calls << Call{"readText", path, {}};
    TextRead read;
    if (m_files.contains(path)) {
        QByteArray bytes = m_files.value(path).toUtf8();
        read.truncated = maxBytes > 0 && bytes.size() > maxBytes;
        if (read.truncated)
            bytes = part == Part::Tail ? bytes.right(maxBytes) : bytes.left(maxBytes);
        read.text = QString::fromUtf8(bytes);
        read.ok = true;
    } else {
        read.error = "no such file";
    }
    deliver([done = std::move(done), read] { done(read); });
}

void FakeLocalRunner::listDir(const QString &path, std::function<void(const DirListing &)> done) {
    m_calls << Call{"listDir", path, {}};
    DirListing listing;
    if (m_dirs.contains(path)) {
        listing.entries = m_dirs.value(path);
        listing.ok = true;
    } else {
        listing.error = "not a folder";
    }
    deliver([done = std::move(done), listing] { done(listing); });
}

void FakeLocalRunner::exists(const QString &path, std::function<void(bool)> done) {
    m_calls << Call{"exists", path, {}};
    const bool found = has(path);
    deliver([done = std::move(done), found] { done(found); });
}

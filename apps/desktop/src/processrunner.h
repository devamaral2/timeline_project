#pragma once

#include "localrunner.h"

// The real LocalRunner: QProcess for programs (async, never waiting on the
// GUI thread), a worker thread for file reads and folder listings. While a
// program runs, a QEventLoopLocker keeps the app from quitting under it.
class ProcessRunner : public LocalRunner {
    Q_OBJECT

public:
    explicit ProcessRunner(QObject *parent = nullptr) : LocalRunner(parent) {}

    void run(const QString &program, const QStringList &args, const QString &workDir,
             std::function<void(const ProcessResult &)> done, int timeoutMs = 30000) override;
    RunningProcess *start(const QString &program, const QStringList &args, const QString &workDir) override;
    void readText(const QString &path, qint64 maxBytes, Part part, std::function<void(const TextRead &)> done) override;
    void listDir(const QString &path, std::function<void(const DirListing &)> done) override;
    void exists(const QString &path, std::function<void(bool)> done) override;

private:
    // Runs `work` on the thread pool and delivers its result here, on the
    // GUI thread, unless this runner is gone by then.
    template <typename T>
    void offload(std::function<T()> work, std::function<void(const T &)> done);
};

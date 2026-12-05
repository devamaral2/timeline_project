#include "processrunner.h"

#include <QDir>
#include <QEventLoopLocker>
#include <QFile>
#include <QFileInfo>
#include <QPointer>
#include <QProcess>
#include <QProcessEnvironment>
#include <QThreadPool>
#include <QTimer>
#include <memory>

namespace {

// git must never wait for a password or take locks a status call does not need.
QProcessEnvironment environment() {
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    env.insert("GIT_TERMINAL_PROMPT", "0");
    env.insert("GIT_OPTIONAL_LOCKS", "0");
    return env;
}

QString startError(QProcess &process) {
    return process.errorString().isEmpty() ? QStringLiteral("failed to start") : process.errorString();
}

class Streaming : public RunningProcess {
public:
    Streaming(const QString &program, const QStringList &args, const QString &workDir, QObject *parent)
        : RunningProcess(parent) {
        m_process.setProcessEnvironment(environment());
        if (!workDir.isEmpty())
            m_process.setWorkingDirectory(workDir);
        connect(&m_process, &QProcess::readyReadStandardOutput, this,
                [this] { emit output(QString::fromUtf8(m_process.readAllStandardOutput()), false); });
        connect(&m_process, &QProcess::readyReadStandardError, this,
                [this] { emit output(QString::fromUtf8(m_process.readAllStandardError()), true); });
        connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
            // Only a failed start has no `finished` after it.
            if (error == QProcess::FailedToStart)
                end(-1, startError(m_process));
        });
        connect(&m_process, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
            end(status == QProcess::NormalExit ? code : -1,
                status == QProcess::NormalExit ? QString() : QStringLiteral("crashed or killed"));
        });
        // The locker is held while the program runs, so quitting waits for it.
        m_locker = std::make_unique<QEventLoopLocker>();
        m_process.start(program, args);
    }

    void write(const QByteArray &data) override { m_process.write(data); }
    void kill() override {
        if (m_process.state() != QProcess::NotRunning)
            m_process.kill();
    }

private:
    void end(int code, const QString &error) {
        if (m_ended)
            return;
        m_ended = true;
        m_locker.reset();
        emit finished(code, error);
        deleteLater();
    }

    QProcess m_process;
    std::unique_ptr<QEventLoopLocker> m_locker;
    bool m_ended = false;
};

} // namespace

void ProcessRunner::run(const QString &program, const QStringList &args, const QString &workDir,
                        std::function<void(const ProcessResult &)> done, int timeoutMs) {
    auto *process = new QProcess(this);
    auto locker = std::make_shared<QEventLoopLocker>();
    auto result = std::make_shared<ProcessResult>();
    process->setProcessEnvironment(environment());
    if (!workDir.isEmpty())
        process->setWorkingDirectory(workDir);
    // Delivered once, from the event loop, whichever way the program ends.
    auto finish = [process, locker, result, done = std::move(done)] {
        result->out = QString::fromUtf8(process->readAllStandardOutput());
        result->err = QString::fromUtf8(process->readAllStandardError());
        process->deleteLater();
        done(*result);
    };
    auto finished = std::make_shared<bool>(false);
    auto end = [finish, finished] {
        if (*finished)
            return;
        *finished = true;
        finish();
    };
    connect(process, &QProcess::errorOccurred, this, [process, result, end](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart) {
            result->started = false;
            result->error = startError(*process);
            end();
        }
    });
    connect(process, &QProcess::finished, this, [result, end](int code, QProcess::ExitStatus status) {
        result->exitCode = status == QProcess::NormalExit ? code : -1;
        end();
    });
    if (timeoutMs > 0) {
        auto *timer = new QTimer(process);
        timer->setSingleShot(true);
        connect(timer, &QTimer::timeout, process, [process, result] {
            result->timedOut = true;
            process->kill();
        });
        timer->start(timeoutMs);
    }
    process->start(program, args);
}

RunningProcess *ProcessRunner::start(const QString &program, const QStringList &args, const QString &workDir) {
    return new Streaming(program, args, workDir, this);
}

template <typename T>
void ProcessRunner::offload(std::function<T()> work, std::function<void(const T &)> done) {
    QPointer<ProcessRunner> self(this);
    QThreadPool::globalInstance()->start([self, work = std::move(work), done = std::move(done)]() mutable {
        auto value = std::make_shared<T>(work());
        if (!self)
            return;
        QMetaObject::invokeMethod(self.data(), [self, value, done = std::move(done)] {
            if (self)
                done(*value);
        }, Qt::QueuedConnection);
    });
}

void ProcessRunner::readText(const QString &path, qint64 maxBytes, Part part, std::function<void(const TextRead &)> done) {
    offload<TextRead>(
        [path, maxBytes, part] {
            TextRead read;
            QFile file(path);
            if (!file.open(QIODevice::ReadOnly)) {
                read.error = file.errorString();
                return read;
            }
            const qint64 size = file.size();
            read.truncated = maxBytes > 0 && size > maxBytes;
            if (read.truncated && part == Part::Tail)
                file.seek(size - maxBytes);
            const QByteArray bytes = maxBytes > 0 ? file.read(maxBytes) : file.readAll();
            read.text = QString::fromUtf8(bytes);
            read.ok = true;
            return read;
        },
        std::move(done));
}

void ProcessRunner::listDir(const QString &path, std::function<void(const DirListing &)> done) {
    offload<DirListing>(
        [path] {
            DirListing listing;
            const QDir dir(path);
            if (!dir.exists()) {
                listing.error = QStringLiteral("not a folder");
                return listing;
            }
            const auto infos = dir.entryInfoList(QDir::AllEntries | QDir::NoDotAndDotDot | QDir::Hidden | QDir::System,
                                                 QDir::DirsFirst | QDir::Name | QDir::IgnoreCase);
            for (const QFileInfo &info : infos)
                listing.entries.append({info.fileName(), info.isDir(), info.isSymLink(), info.isDir() ? 0 : info.size()});
            listing.ok = true;
            return listing;
        },
        std::move(done));
}

void ProcessRunner::exists(const QString &path, std::function<void(bool)> done) {
    offload<bool>([path] { return QFileInfo::exists(path); }, std::move(done));
}

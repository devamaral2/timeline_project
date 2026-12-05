#include "sessionstore.h"

#include <QJsonDocument>
#include <QProcess>
#include <QTimer>

void MemorySessionStore::load(const QString &baseUrl, LoadCallback done) {
    QTimer::singleShot(0, this, [this, baseUrl, done = std::move(done)] {
        LoadResult result;
        result.ok = m_error.isEmpty();
        result.error = m_error;
        if (result.ok)
            result.record = m_records.value(baseUrl);
        done(result);
    });
}

void MemorySessionStore::save(const SessionRecord &record, DoneCallback done) {
    QTimer::singleShot(0, this, [this, record, done = std::move(done)] {
        if (m_error.isEmpty())
            m_records.insert(record.baseUrl, record);
        done(m_error.isEmpty(), m_error);
    });
}

void MemorySessionStore::clear(const QString &baseUrl, DoneCallback done) {
    QTimer::singleShot(0, this, [this, baseUrl, done = std::move(done)] {
        if (m_error.isEmpty())
            m_records.remove(baseUrl);
        done(m_error.isEmpty(), m_error);
    });
}

SecretToolSessionStore::SecretToolSessionStore(const QString &executable, QObject *parent)
    : SessionStore(parent), m_executable(executable) {}

void SecretToolSessionStore::run(const QStringList &arguments, const QByteArray &input,
                                 std::function<void(const Outcome &)> done) {
    auto *process = new QProcess(this);
    auto *timeout = new QTimer(process);
    timeout->setSingleShot(true);
    // Unlocking the keyring may wait for the user, so be patient, not endless.
    timeout->setInterval(60000);
    connect(timeout, &QTimer::timeout, process, &QProcess::kill);
    auto finish = [process, done = std::move(done)](bool started, int code) {
        Outcome outcome;
        outcome.started = started;
        outcome.exitCode = code;
        outcome.out = process->readAllStandardOutput();
        outcome.err = QString::fromUtf8(process->readAllStandardError()).trimmed();
        if (!started)
            outcome.err = process->errorString();
        process->deleteLater();
        done(outcome);
    };
    connect(process, &QProcess::errorOccurred, this, [process, finish](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            finish(false, -1);
    });
    connect(process, &QProcess::finished, this, [finish](int code, QProcess::ExitStatus status) {
        finish(true, status == QProcess::NormalExit ? code : -1);
    });
    process->start(m_executable, arguments);
    if (!input.isEmpty())
        process->write(input);
    process->closeWriteChannel();
    timeout->start();
}

void SecretToolSessionStore::load(const QString &baseUrl, LoadCallback done) {
    run({"lookup", "service", "candeia", "base-url", baseUrl}, {}, [done = std::move(done)](const Outcome &outcome) {
        LoadResult result;
        if (!outcome.started) {
            result.ok = false;
            result.error = outcome.err;
        } else if (outcome.exitCode == 0) {
            result.record = SessionRecord::fromJson(QJsonDocument::fromJson(outcome.out).object());
        } else if (!outcome.err.isEmpty() || outcome.exitCode != 1) {
            // Exit 1 with nothing on stderr is "no such secret"; anything else
            // is a keyring that could not be reached.
            result.ok = false;
            result.error = outcome.err.isEmpty() ? "secret-tool failed" : outcome.err;
        }
        done(result);
    });
}

void SecretToolSessionStore::save(const SessionRecord &record, DoneCallback done) {
    run({"store", "--label=Candeia", "service", "candeia", "base-url", record.baseUrl},
        QJsonDocument(record.toJson()).toJson(QJsonDocument::Compact), [done = std::move(done)](const Outcome &outcome) {
            const bool ok = outcome.started && outcome.exitCode == 0;
            done(ok, ok ? QString() : (outcome.err.isEmpty() ? "secret-tool failed" : outcome.err));
        });
}

void SecretToolSessionStore::clear(const QString &baseUrl, DoneCallback done) {
    run({"clear", "service", "candeia", "base-url", baseUrl}, {}, [done = std::move(done)](const Outcome &outcome) {
        // `clear` of a secret that is not there is fine.
        const bool ok = outcome.started && (outcome.exitCode == 0 || (outcome.exitCode == 1 && outcome.err.isEmpty()));
        done(ok, ok ? QString() : (outcome.err.isEmpty() ? "secret-tool failed" : outcome.err));
    });
}

#pragma once

#include <QHash>
#include <QObject>
#include <functional>

#include "domain.h"

// Where the signed-in session is kept between runs. Tokens never go to a plain
// file: the real store is the system keyring (Secret Service) and, when that is
// unavailable, the app says so and keeps the session in memory only. Every
// method answers asynchronously, exactly once.
class SessionStore : public QObject {
    Q_OBJECT

public:
    explicit SessionStore(QObject *parent = nullptr) : QObject(parent) {}

    struct LoadResult {
        bool ok = true;         // false: the store itself could not be reached
        SessionRecord record;   // invalid when nothing is stored for this server
        QString error;
    };
    using LoadCallback = std::function<void(const LoadResult &)>;
    using DoneCallback = std::function<void(bool ok, const QString &error)>;

    // One session per server address: a local worktree and production never
    // share one.
    virtual void load(const QString &baseUrl, LoadCallback done) = 0;
    virtual void save(const SessionRecord &record, DoneCallback done) = 0;
    virtual void clear(const QString &baseUrl, DoneCallback done) = 0;
};

// Keeps sessions in memory: the offscreen tests, `--demo`, and the fallback
// while the keyring is unavailable.
class MemorySessionStore : public SessionStore {
    Q_OBJECT

public:
    explicit MemorySessionStore(QObject *parent = nullptr) : SessionStore(parent) {}

    // Makes every call report that the store is unreachable.
    void setUnavailable(const QString &error) { m_error = error; }
    SessionRecord stored(const QString &baseUrl) const { return m_records.value(baseUrl); }
    void put(const SessionRecord &record) { m_records.insert(record.baseUrl, record); }

    void load(const QString &baseUrl, LoadCallback done) override;
    void save(const SessionRecord &record, DoneCallback done) override;
    void clear(const QString &baseUrl, DoneCallback done) override;

private:
    QHash<QString, SessionRecord> m_records;
    QString m_error;
};

// The Secret Service through `secret-tool` (libsecret's command line), run as
// an asynchronous QProcess. The secret is the session record as JSON and goes
// to the tool on stdin, never on its command line; it is looked up by the
// attributes `service candeia base-url <url>`.
class SecretToolSessionStore : public SessionStore {
    Q_OBJECT

public:
    explicit SecretToolSessionStore(const QString &executable = "secret-tool", QObject *parent = nullptr);

    void load(const QString &baseUrl, LoadCallback done) override;
    void save(const SessionRecord &record, DoneCallback done) override;
    void clear(const QString &baseUrl, DoneCallback done) override;

private:
    // Runs the tool, feeding it `input`, and reports its exit state.
    struct Outcome {
        bool started = false;
        int exitCode = -1;
        QByteArray out;
        QString err;
    };
    void run(const QStringList &arguments, const QByteArray &input, std::function<void(const Outcome &)> done);

    QString m_executable;
};

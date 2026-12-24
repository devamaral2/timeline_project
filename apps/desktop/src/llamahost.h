#pragma once

#include <QByteArray>
#include <QHash>
#include <QJsonObject>
#include <QList>
#include <QNetworkAccessManager>
#include <QObject>
#include <QPointer>
#include <QProcess>
#include <QProcessEnvironment>
#include <QString>
#include <QStringList>
#include <QTimer>
#include <functional>

#include "agentsession.h"
#include "localmodels.h"

class QNetworkReply;

// The answer to "give me the program running this model": it is up and answering, or why it is not.
struct LlamaReady {
    bool ok = false;
    // When not ok: `missing` (no llama-server on this computer), `version` (a build the app does not use; `detail` is it),
    // `modelFile` (the model's file is not whole), `memory` (it ran out of memory loading the model), `process` (it ended or never
    // listened), `timeout` (it did not finish loading in time).
    QString kind;
    // The program's own last words (paths dropped) or the build.
    QString detail;
    // The id of the model it runs.
    QString model;
    // What the server itself says it opened: `n_ctx` of its slot, and the `reasoning_effort` values the model's template renders.
    int contextTokens = 0;
    QStringList efforts;
};

// The `llama-server` of this computer (llama.cpp), run for the local models (ADR 0091). ONE process at a time, started when a
// session needs a model, asked for another model it is stopped and started again, and stopped when nobody used it for a while or
// when the app ends. It listens only on 127.0.0.1, on a free port, behind an API key made for each start that never appears in the
// list of processes (it goes in the environment, not in the arguments), with no web interface, in an environment that is a list of
// what is let through. The kernel kills it when the app does (PR_SET_PDEATHSIG), also when the app dies without a word.
//
// The sessions do not know any of that: they `acquire` a model, hold the lease while a turn runs (`release` it after), and talk to
// the server by `get`/`post`, which add the key and never go through a proxy.
class LlamaHost : public QObject {
    Q_OBJECT

public:
    explicit LlamaHost(QObject *parent = nullptr);
    ~LlamaHost() override;

    // The programs that may run the models, in the order they are tried: `$CANDEIA_LLAMA_SERVER` alone when it is set (the tests point it
    // at a fake); else the `llama-server` of the PATH, and the one the app set up itself (`LlamaInstall`). The person's own wins when it
    // is a build the app uses; the app's package is for when there is none that serves (ticket #531).
    struct Candidate {
        QString path;
        QString source; // `env`, `path` or `app`
    };
    QList<Candidate> candidates() const { return candidateList(m_appProgram); }
    static QList<Candidate> candidateList(const std::function<QString()> &app);
    // The first of them (the one of `$CANDEIA_LLAMA_SERVER`, else the PATH's, else the app's), "" when there is none. Not proof it serves.
    static QString executable();
    // Where the app's own package is when it is set up. The default reads the app's folder; the tests replace it.
    void setAppProgram(std::function<QString()> finder) { m_appProgram = std::move(finder); }
    // The program that was read and serves: its path, where it came from (`env`, `path` or `app`) and its build. Empty until `checkSetup`
    // finds one.
    QString program() const { return m_program; }
    QString programSource() const { return m_programSource; }
    int programBuild() const { return m_programBuild; }
    // A program was set up or taken away: look again at the next use.
    void forgetProgram();
    // The cards of the program (`--list-devices`), for the "does it fit" rule: runs only the program that serves, nothing else.
    void listDevices(std::function<void(const QString &)> done);
    // 13368 from "version: 1.2.0-dev (build 13368, commit 7b923e60a)" (what b13368 prints, on stderr); -1 when it says no build.
    static int buildOf(const QString &versionText);
    // The environment the program gets: what `allowed` lists (never a `LLAMA_ARG_*`, which can change its address and its key; no
    // credential of the person's shell), and the key in `LLAMA_API_KEY`.
    static QProcessEnvironment environmentFor(const QProcessEnvironment &app, const QByteArray &key);
    static bool isAllowedVariable(const QString &name);
    // The arguments of a start: the model, the loopback address, the port, the context, one slot (the context is not split), no web
    // interface. The key is NOT among them.
    static QStringList argumentsFor(const LocalModel &model, const QString &file, int port);
    // Why the program ended before or after it was ready, from its own last words and how it ended: `memory` or `process`.
    static QString classifyExit(const QString &output, int exitCode, QProcess::ExitStatus status);
    // The last words, as one line for the screen: no folders (a path is the person's), short.
    static QString tidy(const QString &output);

    // Is it there and a build the app uses (the oldest any model needs: `LocalModels::kMinServerBuild`). Remembered once it is.
    void checkSetup(std::function<void(const AgentSetup &)> done);

    // Runs `model` and calls `done` when the server answers (or says why not). With `ok` the caller holds a lease and must `release`
    // it; the server stays up for as long as someone holds one. Another model asked for while a lease is held waits for it.
    void acquire(const LocalModel &model, QObject *owner, std::function<void(const LlamaReady &)> done);
    void release();

    // The server's HTTP API (key added, proxy never used). Null when no server is up.
    QNetworkReply *get(const QString &path);
    QNetworkReply *post(const QString &path, const QJsonObject &body, bool stream);

    bool running() const { return m_state == State::Ready || m_state == State::Starting; }
    bool loading() const { return m_state == State::Starting; }
    QString modelId() const { return m_modelId; }
    qint64 pid() const;
    QString baseUrl() const;
    // Why the last process ended without being asked to (`memory`, `process`), "" when it did not.
    QString lastDeath() const { return m_death; }
    QString lastDeathDetail() const { return m_deathDetail; }
    int leases() const { return m_leases; }

    // The time with nobody using it before it is stopped (10 minutes), and the time it may take to load (10 minutes; a 12 GB file
    // from a slow disk takes minutes). The tests shorten both.
    static constexpr int kIdleMs = 10 * 60 * 1000;
    static constexpr int kLoadMs = 10 * 60 * 1000;
    void setIdleTimeout(int milliseconds) { m_idle.setInterval(milliseconds); }
    void setLoadTimeout(int milliseconds) { m_loadMs = milliseconds; }
    void setPollInterval(int milliseconds) { m_pollMs = milliseconds; }

    // Stops the program (SIGTERM, then SIGKILL after a few seconds). The sessions that held a lease see their request fail.
    void stop();

signals:
    void stateChanged();
    void programChanged();
    // A lease was taken or given back (a screen that says "in use" looks again).
    void leasesChanged();

private:
    enum class State { Stopped, Starting, Ready, Stopping };
    struct Waiter {
        LocalModel model;
        QPointer<QObject> owner;
        std::function<void(const LlamaReady &)> done;
    };

    void ensureVersion(std::function<void(bool found, int build, const QString &text)> then);
    void tryProgram(QList<Candidate> list, int index, bool anyFound, int firstBuild, QString firstText,
                    std::function<void(bool, int, const QString &)> then);
    void runProgram(const QString &path, const QStringList &arguments, int timeoutMs, std::function<void(bool started, const QString &text)> done);
    void pump();
    void startFor(const LocalModel &model);
    void failStart(const QString &kind, const QString &detail);
    void poll();
    void becameReady(const QJsonObject &props);
    void deliver();
    void onFinished(QProcess *process, int exitCode, QProcess::ExitStatus status);
    QNetworkReply *send(const QString &method, const QString &path, const QJsonObject &body, bool stream, int timeoutMs);

    QNetworkAccessManager m_http;
    QList<Waiter> m_waiters;
    QPointer<QProcess> m_process;
    QList<QPointer<QProcess>> m_stopped; // processes the app ended on purpose: what they leave behind is not a death
    State m_state = State::Stopped;
    QString m_modelId;
    int m_port = 0;
    QByteArray m_key;
    QString m_output; // the tail of what the program wrote
    int m_contextTokens = 0;
    QStringList m_efforts;
    int m_leases = 0;
    QString m_death;
    QString m_deathDetail;
    bool m_versionRead = false;
    int m_build = -1;
    QString m_versionText;
    QString m_program;
    QString m_programSource;
    int m_programBuild = -1;
    std::function<QString()> m_appProgram;
    QTimer m_idle;
    QTimer m_loadTimer;
    QTimer m_pollTimer;
    int m_loadMs = kLoadMs;
    int m_pollMs = 250;
    bool m_polling = false;
};

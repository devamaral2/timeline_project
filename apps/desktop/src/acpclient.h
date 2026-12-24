#pragma once

#include <QJsonObject>
#include <QJsonValue>
#include <QObject>
#include <QProcess>
#include <QProcessEnvironment>
#include <QTimer>
#include <functional>

// One program that speaks the Agent Client Protocol on its standard input and output (JSON-RPC 2.0, one object per line): the
// wire under AcpSession. It starts the program, matches the answers with the calls, and hands up what the program asks of the host
// and tells it. It knows nothing of OpenCode: which arguments, environment and folder is the caller's.
class AcpClient : public QObject {
    Q_OBJECT

public:
    // What an answer came to: `error` is empty on success, else the JSON-RPC error ({code, message}); `process_exited` (code -1)
    // when the program ended before answering.
    using Reply = std::function<void(const QJsonValue &result, const QJsonObject &error)>;

    AcpClient(const QString &program, const QStringList &arguments, const QProcessEnvironment &environment, const QString &folder,
              QObject *parent = nullptr);
    ~AcpClient() override;

    qint64 pid() const { return m_pid; }
    bool alive() const { return m_started && !m_finished; }
    bool hasFinished() const { return m_finished; }
    // The program could not be started at all (not installed, bad folder).
    bool startFailed() const { return m_startFailed; }

    // A call to the program; `done` runs once. Returns the id of the call.
    int call(const QString &method, const QJsonObject &params, Reply done = {});
    // A message that is not answered (`session/cancel`).
    void notify(const QString &method, const QJsonObject &params);
    // The answer to a request of the program (`request`).
    void respond(const QJsonValue &id, const QJsonObject &result);
    void respondError(const QJsonValue &id, int code, const QString &message);

    // Ends the input: the program finishes what it does and leaves by itself.
    void closeInput();
    // SIGTERM, then SIGKILL if it persists.
    void terminate();

signals:
    // The program asks something of the host (`session/request_permission`...): answer with respond() / respondError().
    void request(const QJsonValue &id, const QString &method, const QJsonObject &params);
    // What it tells the host without waiting for an answer (`session/update`).
    void notification(const QString &method, const QJsonObject &params);
    void stderrText(const QString &text);
    void started(qint64 pid);
    // exitCode is -1 when it crashed, was killed or never started (`error` then says why).
    void finished(int exitCode, const QString &error);

private:
    void write(const QJsonObject &object);
    void receive(const QByteArray &chunk);
    void receiveLine(const QJsonObject &object);
    void markFinished(int exitCode, const QString &error, bool startFailed);

    QProcess m_process;
    QTimer m_kill;
    QByteArray m_buffer;
    QList<QByteArray> m_held; // written before the program was up
    QHash<int, Reply> m_pending;
    qint64 m_pid = 0;
    int m_counter = 0;
    bool m_started = false;
    bool m_finished = false;
    bool m_startFailed = false;
    bool m_terminating = false;
};

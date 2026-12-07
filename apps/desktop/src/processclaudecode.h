#pragma once

#include <QPointer>
#include <QProcess>
#include <QTimer>

#include "claudecode.h"

// The real `claude`: a QProcess per session, never waiting on the GUI thread.
// The program is `$CANDEIA_CLAUDE` when set (tests point it at a fake executable;
// so can a user whose `claude` is not on PATH), else `claude` from PATH.
class ProcessClaudeProcess : public ClaudeProcess {
    Q_OBJECT

public:
    ProcessClaudeProcess(const QString &program, const ClaudeStartOptions &options, QObject *parent = nullptr);
    ~ProcessClaudeProcess() override;

    void closeInput() override;
    void terminate() override;

protected:
    void write(const QByteArray &bytes) override;

private:
    QProcess m_process;
    QTimer m_kill;
    bool m_terminating = false;
};

class ProcessClaudeCode : public ClaudeCode {
    Q_OBJECT

public:
    explicit ProcessClaudeCode(QObject *parent = nullptr) : ClaudeCode(parent) {}
    ~ProcessClaudeCode() override;

    // `$CANDEIA_CLAUDE`, else `claude` on PATH, else just "claude" (which then
    // fails to start and says so).
    static QString executable();

    ClaudeProcess *start(const ClaudeStartOptions &options) override;
    void checkSetup(std::function<void(const ClaudeSetup &)> done) override;

private:
    QList<QPointer<ProcessClaudeProcess>> m_live;
};

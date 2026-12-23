#pragma once

// Ticket 272: the recorded stdout of `claude` (tests/fixtures/claude-stream/*.stdout.jsonl)
// and the fake executable that replays them (tests/fixtures/fake-claude).

#include <QString>
#include <QtTest>

#define CLAUDE_STREAM(name) QFINDTESTDATA("fixtures/claude-stream/" name ".stdout.jsonl")
#define FAKE_CLAUDE_EXECUTABLE() QFINDTESTDATA("fixtures/fake-claude")

// The child only gets the variables claudeEnvironment lets through, so what drives the fake
// (FAKE_CLAUDE_*) is set by a script around it, written to `folder` as `claude`.
#include <QFile>
#include <QMap>
inline QString fakeClaudeWith(const QString &folder, const QMap<QString, QString> &variables) {
    QString script = "#!/bin/sh\n";
    for (auto it = variables.cbegin(); it != variables.cend(); ++it)
        script += "export " + it.key() + "='" + QString(it.value()).replace('\'', "'\\''") + "'\n";
    script += "exec '" + FAKE_CLAUDE_EXECUTABLE() + "' \"$@\"\n";
    const QString path = folder + "/claude";
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(script.toUtf8()) < 0)
        return {};
    file.close();
    file.setPermissions(QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return path;
}

// Ticket 275: what `claude` answers to `initialize` (commands, agents, models), recorded
// and without the account: `process->setControlReply("initialize", claudeInitializeReply())`.
#include <QJsonDocument>
#include <QJsonObject>
inline QJsonObject claudeInitializeReply() {
    QFile file(QFINDTESTDATA("fixtures/claude-stream/initialize_commands.json"));
    return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
}

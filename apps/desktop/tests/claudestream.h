#pragma once

// Ticket 272: the recorded stdout of `claude` (tests/fixtures/claude-stream/*.stdout.jsonl)
// and the fake executable that replays them (tests/fixtures/fake-claude).

#include <QString>
#include <QtTest>

#define CLAUDE_STREAM(name) QFINDTESTDATA("fixtures/claude-stream/" name ".stdout.jsonl")
#define FAKE_CLAUDE_EXECUTABLE() QFINDTESTDATA("fixtures/fake-claude")

// Ticket 275: what `claude` answers to `initialize` (commands, agents, models), recorded
// and without the account: `process->setControlReply("initialize", claudeInitializeReply())`.
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
inline QJsonObject claudeInitializeReply() {
    QFile file(QFINDTESTDATA("fixtures/claude-stream/initialize_commands.json"));
    return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
}

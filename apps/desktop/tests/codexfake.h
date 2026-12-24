#pragma once

#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMap>
#include <QString>
#include <QtTest>

// The fake `codex` of the tests (tests/fixtures/fake-codex): an executable that speaks the app-server protocol, driven by a script.
#define FAKE_CODEX_EXECUTABLE() QFINDTESTDATA("fixtures/fake-codex")

// A `codex` in `folder` that runs the fake with `variables` exported. Returns its path.
inline QString fakeCodexWith(const QString &folder, const QMap<QString, QString> &variables) {
    QString script = "#!/bin/sh\n";
    for (auto it = variables.cbegin(); it != variables.cend(); ++it)
        script += "export " + it.key() + "='" + QString(it.value()).replace('\'', "'\\''") + "'\n";
    script += "exec '" + FAKE_CODEX_EXECUTABLE() + "' \"$@\"\n";
    const QString path = folder + "/codex";
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(script.toUtf8()) < 0)
        return {};
    file.close();
    file.setPermissions(QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return path;
}

// A scenario of tests/fixtures/codex/<name>.json.
inline QString codexScenario(const QString &name) {
    return QFINDTESTDATA("fixtures/codex/" + name + ".json");
}

// What the fake wrote to its log: one object per line.
inline QList<QJsonObject> codexLog(const QString &path) {
    QList<QJsonObject> lines;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return lines;
    for (const QByteArray &line : file.readAll().split('\n'))
        if (!line.trimmed().isEmpty())
            lines << QJsonDocument::fromJson(line).object();
    return lines;
}

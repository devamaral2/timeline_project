#pragma once

#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMap>
#include <QString>
#include <QtTest>

#include "localmodels.h"

// The fake `llama-server` of the tests (tests/fixtures/fake-llama-server): an executable that speaks the part of the HTTP API the app uses,
// driven by a script. No real server, no model, no network beyond 127.0.0.1.
#define FAKE_LLAMA_EXECUTABLE() QFINDTESTDATA("fixtures/fake-llama-server")

// A `llama-server` in `folder` that runs the fake with `variables` exported. Returns its path.
inline QString fakeLlamaWith(const QString &folder, const QMap<QString, QString> &variables) {
    QString script = "#!/bin/sh\n";
    for (auto it = variables.cbegin(); it != variables.cend(); ++it)
        script += "export " + it.key() + "='" + QString(it.value()).replace('\'', "'\\''") + "'\n";
    script += "exec '" + FAKE_LLAMA_EXECUTABLE() + "' \"$@\"\n";
    const QString path = folder + "/llama-server";
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(script.toUtf8()) < 0)
        return {};
    file.close();
    file.setPermissions(QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return path;
}

// What the script of the fake says (see the top of the fixture); written to `path`.
inline bool writeLlamaScript(const QString &path, const QJsonObject &script) {
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(QJsonDocument(script).toJson()) > 0;
}

// What the fake wrote to its log: one object per line.
inline QList<QJsonObject> llamaLog(const QString &path) {
    QList<QJsonObject> lines;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return lines;
    for (const QByteArray &line : file.readAll().split('\n'))
        if (!line.trimmed().isEmpty())
            lines << QJsonDocument::fromJson(line).object();
    return lines;
}

// The model as downloaded and checked, without its bytes: a sparse file of the catalog's size and the mark #531 writes. Needs
// XDG_DATA_HOME set to a folder of the test first.
inline bool placeModel(const LocalModel &model) {
    if (!QDir().mkpath(QFileInfo(LocalModels::pathOf(model)).absolutePath()))
        return false;
    QFile file(LocalModels::pathOf(model));
    if (!file.open(QIODevice::WriteOnly) || !file.resize(model.bytes))
        return false;
    file.close();
    QFile mark(LocalModels::markPathOf(model));
    return mark.open(QIODevice::WriteOnly) && mark.write(LocalModels::markTextOf(model).toUtf8()) > 0;
}

#include "localchatstore.h"

#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSaveFile>
#include <QStandardPaths>

#include "privatefiles.h"

namespace LocalChatStore {

QString folder() {
    const QString base = QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation);
    return QDir::cleanPath(base + QStringLiteral("/candeia/local-chats"));
}

bool validId(const QString &sessionId) {
    static const QRegularExpression ok(QStringLiteral("^[A-Za-z0-9-]{8,64}$"));
    return ok.match(sessionId).hasMatch();
}

QString pathOf(const QString &sessionId) {
    return validId(sessionId) ? folder() + '/' + sessionId + QStringLiteral(".json") : QString();
}

bool exists(const QString &sessionId) {
    const QString path = pathOf(sessionId);
    return !path.isEmpty() && QFile::exists(path);
}

Chat load(const QString &sessionId) {
    Chat chat;
    const QString path = pathOf(sessionId);
    QFile file(path);
    if (path.isEmpty() || !file.open(QIODevice::ReadOnly))
        return chat;
    const QJsonObject root = QJsonDocument::fromJson(file.readAll()).object();
    chat.model = root.value("model").toString();
    for (const QJsonValue &value : root.value("turns").toArray()) {
        const QJsonObject item = value.toObject();
        Turn turn{item.value("id").toString(), item.value("text").toString(), item.value("answer").toString(),
                  item.value("status").toString()};
        if (!turn.id.isEmpty())
            chat.turns << turn;
    }
    return chat;
}

bool save(const QString &sessionId, const Chat &chat) {
    const QString path = pathOf(sessionId);
    if (path.isEmpty() || !keepPrivate(path))
        return false;
    QJsonArray turns;
    for (const Turn &turn : chat.turns)
        turns << QJsonObject{{"id", turn.id}, {"text", turn.text}, {"answer", turn.answer}, {"status", turn.status}};
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly))
        return false;
    file.setPermissions(QFile::ReadOwner | QFile::WriteOwner);
    file.write(QJsonDocument(QJsonObject{{"model", chat.model}, {"turns", turns}}).toJson(QJsonDocument::Compact));
    return file.commit();
}

void remove(const QString &sessionId) {
    const QString path = pathOf(sessionId);
    if (!path.isEmpty())
        QFile::remove(path);
}

} // namespace LocalChatStore

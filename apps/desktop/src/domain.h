#pragma once

// Plain structs for what the API sends, parsed tolerantly (unknown fields are
// ignored, a missing one is empty) and handed to QML as QVariantMaps. Tickets
// append their own structs (TaskItem, Turn, AgendaBlock, Artifact ...) at the
// end, each with `fromJson` and `toVariant`.

#include <QJsonObject>
#include <QString>
#include <QVariantMap>

// What the desktop keeps of a sign-in: both tokens, who it is, and which server
// it belongs to (a local worktree and production never share a session).
struct SessionRecord {
    QString accessToken;
    QString refreshToken;
    QString userId;
    QString email;
    QString name;
    QString baseUrl;

    bool isValid() const { return !accessToken.isEmpty() && !refreshToken.isEmpty(); }
    QJsonObject toJson() const;
    static SessionRecord fromJson(const QJsonObject &object);
    bool operator==(const SessionRecord &other) const;
};

// GET /auth/me
struct UserInfo {
    QString userId;
    QString email;
    QString name;

    static UserInfo fromJson(const QJsonObject &object);
};

// GET /api/projects: `diario` (personal) comes first.
struct Project {
    QString id;
    QString name;
    bool personal = false;

    static Project fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

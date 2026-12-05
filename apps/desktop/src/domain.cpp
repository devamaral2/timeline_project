#include "domain.h"

QJsonObject SessionRecord::toJson() const {
    return {{"accessToken", accessToken}, {"refreshToken", refreshToken}, {"userId", userId},
            {"email", email},             {"name", name},                 {"baseUrl", baseUrl}};
}

SessionRecord SessionRecord::fromJson(const QJsonObject &object) {
    return {object.value("accessToken").toString(), object.value("refreshToken").toString(),
            object.value("userId").toString(),      object.value("email").toString(),
            object.value("name").toString(),        object.value("baseUrl").toString()};
}

bool SessionRecord::operator==(const SessionRecord &other) const {
    return accessToken == other.accessToken && refreshToken == other.refreshToken && userId == other.userId
           && email == other.email && name == other.name && baseUrl == other.baseUrl;
}

UserInfo UserInfo::fromJson(const QJsonObject &object) {
    return {object.value("userId").toString(), object.value("email").toString(), object.value("name").toString()};
}

Project Project::fromJson(const QJsonObject &object) {
    return {object.value("id").toString(), object.value("name").toString(), object.value("personal").toBool()};
}

QVariantMap Project::toVariant() const {
    return {{"id", id}, {"name", name}, {"personal", personal}};
}

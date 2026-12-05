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

TaskItem TaskItem::fromJson(const QJsonObject &object) {
    const QJsonObject project = object.value("project").toObject();
    TaskItem task;
    task.id = object.value("id").toString();
    task.actor = object.value("actor").toString();
    task.kind = object.value("kind").toString();
    task.status = object.value("status").toString();
    task.name = object.value("name").toString();
    task.situation = object.value("situation").toString();
    task.projectId = project.value("id").toString();
    task.projectName = project.value("name").toString();
    task.personal = project.value("personal").toBool();
    task.longRunning = object.value("longRunning").toBool();
    task.startedAt = object.value("startedAt").toString();
    task.estimatedFinishAt = object.value("estimatedFinishAt").toString();
    task.modelProvider = object.value("model").toObject().value("provider").toString();
    task.hermes = object.value("hermes").toBool();
    return task;
}

QVariantMap TaskItem::toVariant() const {
    return {{"id", id},         {"actor", actor},         {"kind", kind},
            {"status", status}, {"name", name},           {"situation", situation},
            {"projectName", projectName}, {"personal", personal}, {"hermes", hermes},
            {"provider", modelProvider}};
}

TaskRequestRef TaskRequestRef::fromJson(const QJsonObject &object) {
    return {object.value("id").toString(), object.value("name").toString(), object.value("kind").toString()};
}

Artifact Artifact::fromJson(const QJsonObject &object) {
    const QJsonObject project = object.value("project").toObject();
    Artifact artifact;
    artifact.id = object.value("id").toString();
    artifact.name = object.value("name").toString();
    artifact.type = object.value("type").toString();
    artifact.body = object.value("data").toObject().value("body").toString();
    artifact.projectName = project.value("name").toString();
    artifact.personal = project.value("personal").toBool();
    return artifact;
}

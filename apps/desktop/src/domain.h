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

// ---- Tasks (ticket 261) ----

// One card of GET /api/tasks/tracked (TaskCardDto), with what the left bar
// reads: no dates for display, only `startedAt` to order the execution drawer.
struct TaskItem {
    QString id; // for kind "chat" this is the conversation id
    QString actor; // "human" | "agent"
    QString kind;
    QString status; // empty for a reference task
    QString name;
    QString situation; // "to_review" | "reviewed" | "bookmarked", empty when none
    QString projectId;
    QString projectName;
    bool personal = false;
    bool longRunning = false;
    QString startedAt; // ISO-8601, empty when it never started
    QString estimatedFinishAt; // ISO-8601, the end of an agenda block, empty when none
    QString modelProvider; // "anthropic" | "openai" | "openrouter", empty without a model choice
    bool hermes = false;

    static TaskItem fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// ---- Agenda and artifacts (ticket 262) ----

// What `GET /api/tasks/{id}` says about the chat/request tasks that created or
// changed a task (`requests[]`): `id` is the conversation id when `kind` is "chat".
struct TaskRequestRef {
    QString id;
    QString name;
    QString kind;

    static TaskRequestRef fromJson(const QJsonObject &object);
};

// One artifact of GET /api/artifacts, with the markdown body when it has one
// (`data.body`: notes, summaries, transcripts); food, sleep and the like are
// structured and have none.
struct Artifact {
    QString id;
    QString name;
    QString type; // text, news, email_summary, ...
    QString body;
    QString projectName;
    bool personal = false;

    static Artifact fromJson(const QJsonObject &object);
};

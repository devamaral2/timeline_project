#pragma once

// Plain structs for what the API sends, parsed tolerantly (unknown fields are
// ignored, a missing one is empty) and handed to QML as QVariantMaps. Tickets
// append their own structs (TaskItem, ThreadItem, Turn, Artifact ...) at the
// end, each with `fromJson` and `toVariant`.

#include <QJsonObject>
#include <QList>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>
#include <optional>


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

// GET /api/projects: `diario` (personal) comes first. Every project reference of
// the API has this shape, with the mark in use (ADR 0034): the id of a glyph of
// the catalog (see MarkCatalog) and the hue of its colour.
struct Project {
    QString id;
    QString name;
    bool personal = false;
    QString glyph{}; // empty: no mark is drawn
    int hue = -1;    // 0 to 359; -1 is the neutral colour (`null` in the API)

    static Project fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// The `hue` of a project reference.
int projectHueOf(const QJsonObject &project);

// GET /api/projects/mark-catalog: the catalog as sent, or `notModified` (304)
// when the version held is still the current one.
struct MarkCatalogAnswer {
    bool notModified = false;
    QJsonObject catalog;
};

// ---- Chat: requests, turns and traces (ticket 263) ----

// A request's lifecycle: the statuses in which the conversation is still
// being worked on (a turn is running, queued or waiting for the user).
bool isOpenRequestStatus(const QString &status);

// {provider, model, effort} and the switches of the connection: what a model-route (or steps) message carries.
struct ModelChoice {
    QString provider;
    QString model;
    QString effort;
    bool fast = false;      // "Modo rápido", only where the connection has it
    bool ultracode = false; // several agents per task, only where the connection has it

    bool isValid() const { return !provider.isEmpty() && !model.isEmpty(); }
    bool sameModel(const ModelChoice &other) const { return provider == other.provider && model == other.model; }
    bool operator==(const ModelChoice &other) const {
        return sameModel(other) && effort == other.effort && fast == other.fast && ultracode == other.ultracode;
    }
    bool operator!=(const ModelChoice &other) const { return !(*this == other); }
    static ModelChoice fromJson(const QJsonObject &object);
    QJsonObject toJson() const;
    QVariantMap toVariant() const;
};

// One way the person has to reach a model: a provider, the model's id there and what can be chosen there.
struct ModelConnection {
    QString provider;
    QString name; // "OpenRouter"
    QString model;
    QStringList efforts{}; // empty: nothing to choose
    bool fast = false;
    bool ultracode = false;
    bool providerDefault = false; // what `/claude`, `/openai` and `/openrouter` choose
};

// A model of a company, once, with its connections; the first is the preferred one.
struct CompanyModel {
    QString id; // the same between readings: what the favourites keep
    QString name;
    QList<ModelConnection> connections;
};

struct ModelCompany {
    QString id;
    QString name;
    QList<CompanyModel> models;
};

// The free use of the person (spec #436): `off` (this server has none), `limited` or `unlimited` (administrators).
struct FreeUsage {
    QString status; // empty: not known
    QString model;
    int limit = 0;
    int remaining = 0;

    static FreeUsage fromJson(const QJsonObject &object);
};

// GET /api/requests/model/options. The rules of what can be chosen from it are in modelrules.h.
struct ModelOptions {
    QList<ModelCompany> companies;
    ModelChoice defaults;
    FreeUsage free;

    bool isValid() const { return !companies.isEmpty(); }
    static ModelOptions fromJson(const QJsonObject &object);
};

// A model a computer of the person reported, as GET /api/ai/machines lists it.
struct MachineModelInfo {
    QString id;
    QString name;
    QString companyId;
    qint64 bytes = 0;
    QString fit;                 // "good", "slow" or "no"
    QString state;               // "available", "downloading" or "ready"
    qint64 downloadedBytes = -1; // only while downloading

    static MachineModelInfo fromJson(const QJsonObject &object);
};

struct MachineInfo {
    QString id;
    QString name;
    bool online = false;
    QList<MachineModelInfo> models;
};

// GET /api/ai/machines: the computers of the person and what any computer could install.
struct MachineList {
    QList<MachineInfo> machines;
    QList<MachineModelInfo> catalog;

    static MachineList fromJson(const QJsonObject &object);
};

// A message to a model of a computer of the person (POST /api/ai/machines/{id}/turns, ADR 0093): text only.
struct MachineTurn {
    QString id; // the message's id: sent again, it is the same turn
    QString modelId;
    QString message;
    QString projectId; // of a new conversation
    QString sessionId; // of the conversation it continues
    bool allowSensitive = false;

    QJsonObject toJson() const;
};

// Who answers requests by the person's choice (spec #509). `model` invalid: follows the conversation (the checker, the app's).
struct PersonAgent {
    QString id;
    QString kind;   // "receiver", "checker" or "helper"
    QString origin; // which of the ready-made ones it is, empty for the person's own
    QString name;
    QString icon;
    QString when;
    ModelChoice model;
};

// GET /api/ai/agents
struct PersonAgents {
    ModelChoice router;           // invalid: the app's model
    QStringList privateProviders; // the providers the router and the checker may use
    QList<PersonAgent> agents;

    static PersonAgents fromJson(const QJsonObject &object);
};

// POST /api/tasks/transcription-requests: a message that is only the link of a video.
struct TranscriptionRequest {
    bool created = false; // false: that video was already waiting today
    QString taskId;
};

struct TraceField {
    QString label;
    QString value;
};

struct TraceSection {
    QString title;
    QString text;
    bool code = false;
    bool diff = false; // unified-diff lines (" ", "-", "+", "@@"), drawn with colours (Claude Code turns)
};

// One line of a turn's trace. `kind`: request, routing, thought, agent, tool,
// message, answer. `status`: pending, running, done, failed.
struct TraceEntry {
    QString id;
    QString kind;
    QString label;
    QString source;
    QString summary;
    QString status;
    qint64 durationMs = -1;
    QList<TraceField> fields;
    QList<TraceSection> sections;

    static TraceEntry fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// A step of the Assistente route: {id, agent, label, status}.
struct TurnStep {
    QString id;
    QString agent;
    QString label;
    QString status;

    static TurnStep fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// What a turn created or changed: kind is "task" or "artifact".
struct TurnEntity {
    QString kind;
    QString id;
    QString name;
    QString artifactType;
    QString operation;

    static TurnEntity fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// Who answered a turn.
struct AnsweredBy {
    QString provider;
    QString model;

    static AnsweredBy fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// One user message and the answer to it.
struct Turn {
    QString id; // the clientMessageId
    QString route; // steps | model | local (turns of the removed `hermes` route may still come)
    QString status;
    QString text; // what the user sent
    QString createdAt;
    QString finishedAt;
    QString message; // the answer
    QString errorCode;
    QString progress;
    QList<TurnStep> steps;
    QList<TurnEntity> entities;
    QString traceStatus;
    qint64 traceDurationMs = -1;
    QList<TraceField> traceFields;
    QList<TraceEntry> traceEntries;
    AnsweredBy answeredBy;
    // The person's agent that answered; empty when the conversation itself (or the app) did.
    QString agentName;

    bool isOpen() const { return isOpenRequestStatus(status); }
    static Turn fromJson(const QJsonObject &object);
    // Everything QML and later tickets read: id, route, status, text, message,
    // errorCode, progress, open, steps, entities, trace {status, durationMs,
    // fields, entries}, traceCount, durationMs, answeredBy, author, agentName.
    QVariantMap toVariant() const;
};

// GET /api/requests/{id}: a whole conversation (a chat task). The send calls
// answer with the same shape (the Assistente route with just the id).
struct RequestDto {
    QString id;
    QString kind;
    QString route;
    QString status;
    QString title;
    Project project;
    QString text;
    QString message;
    QString progress;
    ModelChoice model;
    QString turnId;
    // Route `local` (ticket 288): the program of a computer that answered (ADR 0032) and the id of the
    // session that holds the conversation in it, on the computer it ran in.
    QString localProgram;
    QString localSessionId;
    QString localModel; // the name of the model that answered ("Bonsai 2 9B")
    QString machineId;  // the computer that holds it, when it is one the API can send turns to
    bool machineOnline = false;
    QString createdAt; // ISO-8601
    QString updatedAt;
    QList<Turn> turns;

    bool isOpen() const { return isOpenRequestStatus(status); }
    bool isValid() const { return !id.isEmpty(); }
    static RequestDto fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// What the "@ Anexar" popover lists: an artifact's id, name and type.
struct ArtifactChoice {
    QString id;
    QString name;
    QString type;

    static ArtifactChoice fromJson(const QJsonObject &object);
    QVariantMap toVariant() const;
};

// One message to send. `route` is steps (Assistente) or model.
struct SendRequest {
    QString route = "steps";
    QString userId;
    QString text;
    QString sessionId; // empty: starts a new conversation
    QString clientMessageId;
    QString projectId;
    ModelChoice model; // steps (optional) and model
    QString contextScreen; // steps only
    QString contextEntityId;
    bool allowSensitive = false; // the person read the warning about sensitive data and sent it anyway
};

// ---- Tasks (ticket 261) ----

// The series a task is an occurrence of, with its rule.
struct TaskRecurrence {
    QString id;
    QString occurrenceOn; // the civil day of this occurrence, "2026-12-25"
    bool detached = false; // edited on its own: it no longer follows the series
    QString frequency; // daily | weekly | monthly | yearly
    int interval = 1;
    int byWeekday = 0; // bit 0 is Sunday
    int byMonthDay = 0;
    int byMonth = 0;
    QString timeOfDay; // "18:30"

    // Whether the task is an occurrence that still follows its series.
    bool follows() const { return !id.isEmpty() && !detached; }
    static TaskRecurrence fromJson(const QJsonObject &object);
};

// A task (TaskCardDto): a card of the Tasks list (GET /api/tasks/tracked), a block of the agenda (GET /api/tasks)
// or a line of a project.
struct TaskItem {
    QString id; // for kind "chat" this is the conversation id
    QString kind; // common | meal | sleep | training, or chat for a conversation of the agenda
    QString status; // todo | reserved | done | cancel; empty for a reference task
    QString name;
    QString projectId;
    QString projectName;
    bool personal = false;
    QString projectGlyph; // the project's mark in use, as in Project
    int projectHue = -1;
    QString startedAt; // ISO-8601, empty without a date; local midnight means the day, with no hour
    QString estimatedFinishAt; // ISO-8601: the end of an agenda block, or the deadline of a long task
    QString priority; // urgent | high | medium | low
    QStringList tags;
    bool longRunning = false;
    QString parentTaskId; // empty when it is not a subtask
    TaskRecurrence recurrence;
    QString updatedAt;

    static TaskItem fromJson(const QJsonObject &object);
};

// ---- Threads (ADR 0045) ----

// The word the app uses for the status of a thread's last run: the statuses of a run (AgentRunStatus) and the finer
// states of its phase, in the vocabulary a turn already has (`Wording.statusWord`, `StatusGlyph`). Empty for a
// routine that never ran.
QString threadStatusOf(const QString &status, const QString &phase);

// One card of the Threads list: a thread of GET /api/threads. The project comes only as an id.
struct ThreadItem {
    QString id; // the conversation's id for a chat or a local chat
    QString kind; // chat | local | run | routine
    QString title; // empty until something names it
    QString situation = QStringLiteral("awaiting_review"); // awaiting_review | reserved | routines | finished
    QString status; // see threadStatusOf
    QString projectId;
    QString localProgram; // kind `local`: the program of a computer that answered (ADR 0032)
    bool scheduled = false; // a schedule still stands: the server refuses to change the situation
    bool awaitingActivation = false; // the schedule waits for the person to turn it on (ADR 0081)
    QString startedAt; // ISO-8601: when the last run was made, which orders the execution drawer
    QString updatedAt; // ISO-8601: the latest activity, which orders the list

    // Whether there is a conversation to open in a tab.
    bool isConversation() const { return kind == QLatin1String("chat") || kind == QLatin1String("local"); }
    static ThreadItem fromJson(const QJsonObject &object);
};

// ---- Local chat (ticket 288, ADR 0032) ----

// What the desktop reports to `PUT /api/requests/local/{sessionId}`: the turns of the conversation with
// the `claude` of this computer (packages/contracts/src/tasks/local-chat-report.ts). The body is strict:
// an empty optional is left out, never sent as null.
struct LocalTraceItem {
    QString tool;
    QString summary;
};

struct LocalTurnReport {
    QString id; // chosen here; the key of the upsert
    QString message;
    // preparing | running | waiting | completed | failed | cancelled | interrupted
    QString status;
    QString answer;
    QList<LocalTraceItem> trace;
    QString model;
    QString effort;
    qint64 inputTokens = -1; // -1: not reported
    qint64 outputTokens = -1;
    double costUsd = -1;
    QString startedAt;  // ISO 8601
    QString finishedAt; // ISO 8601, final turns only

    bool isFinal() const;
    QJsonObject toJson() const;
    static LocalTurnReport fromJson(const QJsonObject &object);
};

// Whether a status of a local turn is one the API never leaves.
bool isFinalLocalStatus(const QString &status);

struct LocalChatReport {
    QString program; // the program of this computer that answered; the API requires it
    QString projectId;
    QString title;
    // This computer's id: the API requires it for `local-model` (the web asks the turns of such a conversation from it) and refuses it
    // for the other programs.
    QString machineId;
    QList<LocalTurnReport> turns; // 1 to 8

    QJsonObject toJson() const;
};

// How the API answered: the id of the task, whether this call made it, and the status it holds of each
// turn of the body (a turn it closed meanwhile comes back final).
struct LocalChatResult {
    struct Turn {
        QString id;
        QString status;
    };
    QString taskId;
    bool created = false;
    QList<Turn> turns;

    static LocalChatResult fromJson(const QJsonObject &object);
};

// ---- The person's computer (ticket 526, ADR 0090) ----

// One program of this computer as the app tells it: `state` is "ready" (installed and signed in),
// "signed_out" (installed, no account) or "missing" (not installed); `version` is only the version
// token ("2.1.337"), empty when it is not known or the program is missing. Nothing else about the
// program leaves the computer: no account, no plan, no path.
struct MachineProgramReport {
    QString program; // "claude", "opencode", "codex"
    QString state;
    QString version;

    QJsonObject toJson() const;
};

// One model this computer can run by itself, as the app tells it (ticket #532): no path, link, hash or revision has a field here.
struct MachineModelReport {
    QString id;        // of the app's catalog
    QString name;      // "Bonsai 2 9B"
    QString company;   // "PrismML"
    QString companyId; // the one the pickers use for the logo
    qint64 bytes = 0;
    QString fit;                 // "good", "slow" or "no"
    QString state;               // "available", "downloading" or "ready"
    qint64 downloadedBytes = -1; // only while downloading; -1 (null in the body) otherwise
    QString failure;             // why the last request did not go on: when "available" "no_space", "needs_program", "does_not_fit" or
                                 // "failed"; when "ready" "in_use" (a delete refused); empty (null) when there is nothing to say

    QJsonObject toJson() const;
    bool operator==(const MachineModelReport &other) const { return toJson() == other.toJson(); }
};

// What a download of a model outside the app's catalog says about it (the API's `machineModelSpecSchema`): only checked parts of an
// address, never the address. The app builds the link itself from them, and `LocalModels::fromSpec` checks every part again before it
// can become a path or a link. A value of another type than the schema's reads as empty (or -1 for the size), so it is refused there.
struct MachineModelSpec {
    QString id;
    QString name;
    QString company;
    QString companyId;
    qint64 bytes = -1;
    QString sha256;
    QString kind; // "huggingface" or "ollama"; whatever else the body said is kept to be refused
    QString repository, revision, file; // huggingface
    QString ollamaName, ollamaTag;      // ollama

    QJsonObject toJson() const;
    static MachineModelSpec fromJson(const QJsonObject &object);
};

// What the person asked from afar, in the answer to a report. `id` grows per computer; it comes again until it is confirmed.
struct MachineModelRequest {
    qint64 id = 0;
    QString modelId;
    QString action; // "download", "stop" or "delete"
    // Only a download says it, and only a model that is not in the catalog needs it. Empty when the body had none or a broken one.
    std::optional<MachineModelSpec> model = {};
};

// What the person asked of this computer from the web (ADR 0093), as `GET /api/ai/machines/{id}/orders` brings it: to run a turn of a
// conversation with a model that is here, or to stop the one that runs. `id` grows per computer and the order comes again until
// the app confirms it with `acceptMachineOrder`.
struct MachineOrder {
    qint64 id = 0;
    QString kind; // "turn", "stop", "folders" or "link_folder"
    QString turnId;
    QString sessionId;
    QString modelId;   // turn orders
    QString message;   // turn orders
    QString projectId; // turn orders and `link_folder`
    bool resume = false; // turn orders: the conversation already has turns here, in this computer's history
    // The folder requests (ADR 0102), which are answered (`answerMachineFolder`) instead of accepted: their id is a text, `id` stays 0.
    QString requestId;
    QString path;         // relative to the person's home folder; "" is the home itself
    bool replace = false; // `link_folder`: the person already said the project's other folder may be changed

    bool isFolderRequest() const { return !requestId.isEmpty(); }
    static MachineOrder fromJson(const QJsonObject &object);
};

// The API's "yes", given once per order: the app runs nothing before it. `reason`: "expired", "cancelled" or "unknown".
struct MachineOrderAcceptance {
    bool accepted = false;
    QString reason;

    static MachineOrderAcceptance fromJson(const QJsonObject &object);
};

// What this computer answers to a folder request (the API's strict `MachineFolderAnswer`, ADR 0102). Only names of folders inside the
// home folder, never where the home is.
struct MachineFolderAnswer {
    struct Folder {
        QString name;
        bool repository = false;
        QString projectId; // of the project linked to it on this computer; "" (null in the body) without one

        QJsonObject toJson() const;
    };
    QString result; // "folders", "linked" or "refused"
    QString reason; // refused: "folder_not_found", "project_has_folder" or "folder_failed"
    bool repository = false;
    QString projectId;
    QList<Folder> folders;
    bool truncated = false;

    static MachineFolderAnswer linked() { return {QStringLiteral("linked"), {}, false, {}, {}, false}; }
    static MachineFolderAnswer refused(const QString &reason) { return {QStringLiteral("refused"), reason, false, {}, {}, false}; }
    QJsonObject toJson() const;
};

// What `PUT /api/ai/machines/{id}` carries (the API's strict `MachineReport`).
struct MachineReport {
    QString name;
    QString os; // "linux"
    QString appVersion;
    QList<MachineProgramReport> programs;
    QList<MachineModelReport> models;
    qint64 handledRequestId = 0; // the highest request this computer has dealt with, for this person
    // The projects with a folder on this computer (ADR 0103): the ids, never a path. Not set, it is not told.
    std::optional<QStringList> linkedProjectIds;

    QJsonObject toJson() const;
};

// How the API answered: the machine it holds and what the person asked of it that is still to do, oldest first.
struct MachineReportResult {
    QString machineId;
    bool online = false;
    QList<MachineModelRequest> requests;

    static MachineReportResult fromJson(const QJsonObject &object);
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
    QString projectGlyph; // the project's mark in use, as in Project
    int projectHue = -1;
    // The screen the server built (ADR 0074), only when one artifact is read:
    // the blocks as they came (ViewBlock.qml draws them) and the hue.
    QVariantList viewBlocks;
    double viewHue = -1;

    static Artifact fromJson(const QJsonObject &object);
};

// ---- Right bar (ticket 264) ----

// PUT /api/requests/{id}/project: the conversation moved to the project, or
// not (the name matched none), in which case `projects` lists the choices.
struct ProjectMove {
    bool moved = false;
    Project project; // the new project, when moved
    QList<Project> projects; // the choices, when not moved
    QString message; // the server's sentence, in its language

    static ProjectMove fromJson(const QJsonObject &object);
};

// GET /api/projects/{id}?taskLimit&artifactLimit: a project with its
// description and the newest tasks and artifacts (with the totals).
struct ProjectDetails {
    Project project;
    QString description;
    QList<TaskItem> tasks;
    int tasksTotal = 0;
    QList<Artifact> artifacts;
    int artifactsTotal = 0;

    bool isValid() const { return !project.id.isEmpty(); }
    static ProjectDetails fromJson(const QJsonObject &object);
    // {id, name, personal, description, tasks: [{id, name, kind, status}],
    // tasksTotal, artifacts: [{id, name, type}], artifactsTotal}
    QVariantMap toVariant() const;
};

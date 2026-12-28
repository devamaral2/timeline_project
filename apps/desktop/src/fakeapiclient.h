#pragma once

#include <QHash>
#include <QMap>
#include <QTimer>
#include <QVariantMap>
#include <optional>

#include "apiclient.h"

// An in-memory server for the offscreen tests and `--demo`. Seed it with data,
// then drive it: hold replies to see a "loading" state, make the next call of a
// method fail, or expire the session. Every reply is delivered later from the
// event loop, like the real client's.
//
// A ticket adds its methods like this:
//
//   void FakeApiClient::listArtifactChoices(ApiCallback<QList<ArtifactChoice>> done) {
//       answer<QList<ArtifactChoice>>("listArtifactChoices", {}, std::move(done),
//                                     [this] { return m_artifactChoices; });
//   }
//
// with a `setArtifactChoices(...)` seeding method beside it. `calls()` records every call.
class FakeApiClient : public ApiClient {
    Q_OBJECT

public:
    explicit FakeApiClient(const QString &baseUrl = "https://fake.invalid", QObject *parent = nullptr);

    // ---- Seeding ----

    // The one account that can sign in.
    void setAccount(const UserInfo &user, const QString &password);
    void setProjects(const QList<Project> &projects) { m_projects = projects; }
    // Ticket 298: what GET /api/projects/mark-catalog answers; without one it is a 404.
    void setMarkCatalog(const QJsonObject &catalog) { m_markCatalog = catalog; }
    // Chat (ticket 263): conversations the server already has; `std::nullopt`
    // options answer 404 like a server with no provider key.
    void setRequests(const QList<RequestDto> &requests);
    void setModelOptions(const ModelOptions &options) { m_modelOptions = options; }
    void setFreeUsage(const FreeUsage &usage) { m_freeUsage = usage; }
    void setMachines(const MachineList &machines) { m_machines = machines; }
    void setPersonAgents(const PersonAgents &agents) { m_personAgents = agents; }
    PersonAgents personAgentsNow() const { return m_personAgents; }
    void setArtifactChoices(const QList<ArtifactChoice> &choices) { m_artifactChoices = choices; }
    // A copy of the conversation as the server holds it now (invalid: none).
    RequestDto request(const QString &id) const;
    // Ends the running turn of a conversation the way the server does when the
    // agent is done: the answer, the trace entries, the final status.
    void finishRequest(const QString &id, const QString &message, const QList<TraceEntry> &entries = {},
                       const QList<TurnEntity> &entities = {});
    // The threads GET /api/threads lists besides the conversations of setRequests (see listThreads).
    void setThreads(const QList<ThreadItem> &threads) { m_threads = threads; }
    // The tasks of the person that GET /api/tasks/tracked answers, in the order given.
    void setTrackedTasks(const QList<TaskItem> &tasks) { m_trackedTasks = tasks; }
    // The situation the server holds of a thread ("" when it has none with this id).
    QString situationOf(const QString &id) const;
    // Ticket 262: the blocks GET /api/tasks?from&to chooses from (those touching
    // the window, newest start first), the requests behind a task, the artifacts.
    void setAgendaBlocks(const QList<TaskItem> &blocks) { m_agenda = blocks; }
    void setTaskRequests(const QString &taskId, const QList<TaskRequestRef> &refs) { m_taskRequests.insert(taskId, refs); }
    void setArtifacts(const QList<Artifact> &artifacts) { m_artifacts = artifacts; }

    // ---- Control ----

    // While held, replies queue up instead of arriving.
    void holdReplies(bool hold);
    int heldCount() const { return int(m_held.size()); }
    // The next `times` calls of `method` fail with `error` (-1: every call; 0: none from now on).
    void failNext(const QString &method, const ApiError &error, int times = 1);
    // What a refresh does: new tokens, handed to the renewal sink first.
    void simulateRenewal(const QString &access, const QString &refresh);
    // What a refused refresh does: the session is gone.
    void simulateExpiry();

    struct Call {
        QString method;
        QVariantMap args;
    };
    const QList<Call> &calls() const { return m_calls; }
    int callCount(const QString &method) const;

    // ---- ApiClient ----

    QString baseUrl() const override { return m_baseUrl; }
    void setBaseUrl(const QString &url) override { m_baseUrl = normaliseBaseUrl(url); }
    SessionRecord session() const override { return m_session; }
    void setSession(const SessionRecord &record) override { m_session = record; }

    void login(const QString &email, const QString &password, ApiCallback<SessionRecord> done) override;
    void me(ApiCallback<UserInfo> done) override;
    void logout(ApiCallback<Unit> done) override;
    void listProjects(ApiCallback<QList<Project>> done) override;
    // GET /api/threads: the threads of setThreads and one for each conversation of setRequests; a seeded thread
    // stands for the conversation with the same id.
    void listThreads(ApiCallback<QList<ThreadItem>> done) override;
    // PUT /api/threads/{id}/situation with the server's rules: 404 unknown, 409 with a schedule that stands.
    void setThreadSituation(const QString &id, const QString &situation, ApiCallback<Unit> done) override;
    void trackedTasks(ApiCallback<QList<TaskItem>> done) override;
    void agendaBlocks(const QString &from, const QString &to, ApiCallback<QList<TaskItem>> done) override;
    void taskRequests(const QString &taskId, ApiCallback<QList<TaskRequestRef>> done) override;
    void artifacts(int limit, ApiCallback<QList<Artifact>> done) override;

    void sendRequest(const SendRequest &request, ApiCallback<RequestDto> done) override;
    void getRequest(const QString &id, ApiCallback<RequestDto> done) override;
    void cancelRequest(const QString &id, ApiCallback<RequestDto> done) override;
    void modelOptions(ApiCallback<ModelOptions> done) override;
    void listArtifactChoices(ApiCallback<QList<ArtifactChoice>> done) override;
    void freeUsage(ApiCallback<FreeUsage> done) override;
    void listMachines(ApiCallback<MachineList> done) override;
    void sendMachineTurn(const QString &machineId, const MachineTurn &turn, ApiCallback<RequestDto> done) override;
    void requestTranscription(const QString &url, ApiCallback<TranscriptionRequest> done) override;
    void personAgents(ApiCallback<PersonAgents> done) override;
    void setAgentModel(const QString &agentId, const ModelChoice &model, ApiCallback<Unit> done) override;
    void setRouterModel(const ModelChoice &model, ApiCallback<Unit> done) override;

    // Ticket 264: GET /api/projects/{id} answers what was seeded for the id
    // (404 otherwise); GET /api/artifacts/{id} looks the id up in the artifacts
    // seeded with setArtifacts (404 otherwise).
    void setProjectDetails(const ProjectDetails &details) { m_projectDetails.insert(details.project.id, details); }
    void projectDetails(const QString &id, int taskLimit, int artifactLimit, ApiCallback<ProjectDetails> done) override;
    void artifact(const QString &id, ApiCallback<Artifact> done) override;
    // PUT /api/requests/{id}/project: matches the project by id or by name
    // (case-insensitive) among setProjects; no match answers moved:false with
    // the whole list; an unknown conversation is a 404.
    void moveConversationProject(const QString &requestId, const QString &project, ApiCallback<ProjectMove> done) override;
    // Ticket 285: POST /api/projects with the server's rules (trimmed name of 1 to 60 characters,
    // 409 for a name the user has, whatever the case, and for `diario`, 400 for a bad one).
    void createProject(const QString &name, ApiCallback<Project> done) override;
    // A 304 (`notModified`) when `version` is the one seeded.
    void markCatalog(const QString &version, ApiCallback<MarkCatalogAnswer> done) override;
    // The projects the server holds now (setProjects and what createProject added).
    QList<Project> projects() const { return m_projects; }

    // Ticket 288: PUT /api/requests/local/{sessionId} with the server's rules: 400 for no turns or more
    // than 8, or no `projectId` on the first call, 404 for a project the user does not have; a turn is an
    // upsert by id, a final one never reopens (the answer says the status the server holds), a new turn
    // closes the open one as interrupted. The conversation becomes a chat task (kind chat, route `local`)
    // that the lists and `getRequest` serve, so the card follows what was reported.
    void reportLocalChat(const QString &sessionId, const LocalChatReport &report,
                         ApiCallback<LocalChatResult> done) override;
    // What each call of `reportLocalChat` carried that the server accepted or refused, in order, as sent.
    struct LocalReport {
        QString sessionId;
        LocalChatReport report;
    };
    const QList<LocalReport> &localReports() const { return m_localReports; }
    // Ticket 526: PUT /api/ai/machines/{id}. The fake keeps what each call carried, in order, as sent
    // (`machineReports()`), and answers with the machine; `failNext("reportMachine", ...)` makes it fail.
    void reportMachine(const QString &machineId, const MachineReport &report,
                       ApiCallback<MachineReportResult> done) override;
    struct MachineCall {
        QString machineId;
        MachineReport report;
    };
    const QList<MachineCall> &machineReports() const { return m_machineReports; }
    // ADR 0093: the orders the person gave this computer from the web. `pushOrder` is the web sending a message (a turn order) or
    // stopping one (a stop order): it gets the next id and waits `pending`; the poll answers the pending orders at once, or, with none,
    // empty after `orderWait` (the real wait is 25 s), and keeps answering the same order until `acceptMachineOrder` says yes to it.
    // `state` is pending, accepted, cancelled or expired (the last two are what the accept says "no" with: `expireOrder`, `cancelOrder`).
    qint64 pushOrder(MachineOrder order);
    void expireOrder(qint64 id) { setOrderState(id, QStringLiteral("expired")); }
    void cancelOrder(qint64 id) { setOrderState(id, QStringLiteral("cancelled")); }
    QString orderState(qint64 id) const { return m_orderStates.value(id, QStringLiteral("unknown")); }
    void setOrderWait(int milliseconds) { m_orderWaitMs = milliseconds; }
    void pollMachineOrders(const QString &machineId, ApiCallback<QList<MachineOrder>> done) override;
    void acceptMachineOrder(const QString &machineId, qint64 orderId, ApiCallback<MachineOrderAcceptance> done) override;
    // ADR 0102: the web asking for the folders of this computer (or to link one). It is in every poll until it is answered or, as when the
    // person stops waiting, `forgetFolderRequest`; an answer to one nobody waits for is a 404. `folderAnswer` is what the web got.
    void pushFolderRequest(const MachineOrder &order) { m_folderRequests << order; }
    void forgetFolderRequest(const QString &requestId);
    std::optional<QJsonObject> folderAnswer(const QString &requestId) const;
    void answerMachineFolder(const QString &machineId, const QString &requestId, const MachineFolderAnswer &answer,
                             ApiCallback<Unit> done) override;
    // What the person asked from afar (ticket #532): in every answer until a report confirms its id, as the server does.
    void setMachineRequests(const QList<MachineModelRequest> &requests) { m_machineRequests = requests; }
    // The statuses the server holds of the turns of a conversation, in order ("id:status").
    QStringList localTurnStatuses(const QString &sessionId) const;
    // The messages the server holds of those turns, in order.
    QStringList localTurnTexts(const QString &sessionId) const;
    // The task id the server gave the conversation ("" when it has none).
    QString localTaskId(const QString &sessionId) const { return m_localTasks.value(sessionId); }
    // Seeds a conversation the server already has, as another run of the app left it.
    void seedLocalChat(const QString &sessionId, const Project &project, const QList<LocalTurnReport> &turns,
                       const QString &program = QStringLiteral("claude"));
    // Somebody renamed the conversation elsewhere (the web, the phone): its card and itself say so.
    void renameThread(const QString &id, const QString &name);

protected:
    // Records the call, then answers with `make()` or with a failure set by
    // failNext(), honouring holdReplies().
    template <typename T>
    void answer(const QString &method, const QVariantMap &args, ApiCallback<T> done, std::function<T()> make) {
        respond<T>(method, args, std::move(done), [make = std::move(make)] { return ApiReply<T>{{}, make()}; });
    }
    // Like answer(), for a call that can fail by its own rules (bad password).
    template <typename T>
    void respond(const QString &method, const QVariantMap &args, ApiCallback<T> done,
                 std::function<ApiReply<T>()> make) {
        m_calls << Call{method, args};
        ApiReply<T> reply;
        if (const auto error = takeFailure(method))
            reply.error = *error;
        else
            reply = make();
        deliver([done = std::move(done), reply] { done(reply); });
    }

private:
    std::optional<ApiError> takeFailure(const QString &method);
    void deliver(std::function<void()> reply);

    QString m_baseUrl;
    SessionRecord m_session;
    UserInfo m_user;
    QString m_password;
    QList<Project> m_projects;
    QJsonObject m_markCatalog;
    QList<RequestDto> m_requests;
    ModelOptions m_modelOptions;
    FreeUsage m_freeUsage;
    MachineList m_machines;
    PersonAgents m_personAgents;
    QStringList m_transcriptions;
    QList<ArtifactChoice> m_artifactChoices;
    int m_requestCount = 0;
    QList<ThreadItem> m_threads;
    QHash<QString, QString> m_situations; // of the conversations of m_requests; awaiting_review without one
    QList<TaskItem> m_trackedTasks;
    QList<ThreadItem> threads() const;
    QList<TaskItem> m_agenda;
    QHash<QString, QList<TaskRequestRef>> m_taskRequests;
    QList<Artifact> m_artifacts;
    QHash<QString, ProjectDetails> m_projectDetails;
    QList<LocalReport> m_localReports;
    QList<MachineCall> m_machineReports;
    QList<MachineModelRequest> m_machineRequests;
    QList<MachineOrder> m_orders;
    QList<MachineOrder> m_folderRequests;
    QHash<QString, QJsonObject> m_folderAnswers;
    QMap<qint64, QString> m_orderStates;
    qint64 m_lastOrderId = 0;
    int m_orderWaitMs = 40;
    QHash<QString, QString> m_localTasks; // session id -> task id
    int m_localCount = 0;
    void setOrderState(qint64 id, const QString &state);
    QList<MachineOrder> pendingOrders() const;
    LocalChatResult applyLocalReport(const QString &sessionId, const LocalChatReport &report, ApiError *error);
    QList<Call> m_calls;
    QHash<QString, QPair<ApiError, int>> m_failures;
    bool m_hold = false;
    QList<std::function<void()>> m_held;
    int m_tokens = 0;
};

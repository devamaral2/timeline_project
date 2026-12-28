#pragma once

#include <QList>
#include <QObject>
#include <QString>
#include <functional>

#include "domain.h"

// Why a call failed, in the terms the window needs: 401 and 429 and "nobody
// answered" read differently to the user.
struct ApiError {
    enum Kind {
        None,
        Network,      // nobody answered (refused, DNS, timeout)
        Unauthorized, // 401 (after a refresh, for authenticated calls)
        Forbidden,    // 403
        NotFound,     // 404
        Conflict,     // 409
        Invalid,      // 400, 422
        RateLimited,  // 429, see retryAfterSeconds
        Unavailable,  // 5xx and anything unexpected
    };
    Kind kind = None;
    int status = 0;
    int retryAfterSeconds = 0;
    QString message; // the server's "error" text when it sent one
    QString code{};  // the server's "code": which refusal it is ("sensitive_data", "machine_offline")

    bool ok() const { return kind == None; }
};

template <typename T>
struct ApiReply {
    ApiError error;
    T value{};

    bool ok() const { return error.ok(); }
};

// "  localhost:3012/ " -> "https://localhost:3012": what every part of the app
// compares and stores as the server's address. Without a scheme it is https.
QString normaliseBaseUrl(const QString &url);

// Whether a normalised address may be talked to: https anywhere, plain http only
// on this computer (localhost, 127.0.0.1 or ::1), since it carries the password
// and the tokens in clear.
bool serverUrlAllowed(const QString &url);

// A call with no body to give back (logout, a PUT).
struct Unit {};

template <typename T>
using ApiCallback = std::function<void(const ApiReply<T> &)>;

// Everything the app asks of the Candeia server, behind one interface so the
// offscreen tests and `--demo` run on FakeApiClient. Every method is
// asynchronous: it returns at once and calls `done` later, on the GUI thread,
// exactly once. New tickets append their methods under their own heading, in
// the same style (`void artifacts(..., ApiCallback<QList<Artifact>> done)`),
// and implement them in both HttpApiClient and FakeApiClient.
class ApiClient : public QObject {
    Q_OBJECT

public:
    explicit ApiClient(QObject *parent = nullptr) : QObject(parent) {}

    // ---- Server and session (ticket 260) ----

    // The one gateway URL for /auth/* and /api/*, no trailing slash.
    virtual QString baseUrl() const = 0;
    virtual void setBaseUrl(const QString &url) = 0;
    // The tokens in use. An invalid record means signed out.
    virtual SessionRecord session() const = 0;
    virtual void setSession(const SessionRecord &record) = 0;

    // POST /auth/login then GET /auth/me. On success the client holds the
    // session and `done` gets the full record. A failing /auth/me after a
    // good login is reported as Unavailable and nothing is kept.
    virtual void login(const QString &email, const QString &password, ApiCallback<SessionRecord> done) = 0;
    virtual void me(ApiCallback<UserInfo> done) = 0;
    // Best effort: tells the server, forgets the session whatever it answers.
    virtual void logout(ApiCallback<Unit> done) = 0;

    // Called after a refresh gave a new token pair and before any call is
    // retried with it, so the pair is stored first (a refresh token dies the
    // moment it is used). `proceed` must be called once the pair is safe.
    using RenewalSink = std::function<void(const SessionRecord &, std::function<void()> proceed)>;
    void setRenewalSink(RenewalSink sink) { m_renewalSink = std::move(sink); }

    // ---- Projects (ticket 260) ----

    virtual void listProjects(ApiCallback<QList<Project>> done) = 0;

    // ---- Chat (ticket 263) ----

    // POST /api/requests or /api/requests/model by `request.route`. The answer
    // carries the conversation's id (the steps route answers with nothing
    // else); 404 on the model route means the route is off on this server.
    virtual void sendRequest(const SendRequest &request, ApiCallback<RequestDto> done) = 0;
    // GET /api/requests/{id}: the conversation with all its turns.
    virtual void getRequest(const QString &id, ApiCallback<RequestDto> done) = 0;
    // POST /api/requests/{id}/cancel (no body): stops the running turn.
    virtual void cancelRequest(const QString &id, ApiCallback<RequestDto> done) = 0;
    // GET /api/requests/model/options: 404 when no provider has a key.
    virtual void modelOptions(ApiCallback<ModelOptions> done) = 0;
    // GET /api/artifacts?limit=20: what "@ Anexar" lists.
    virtual void listArtifactChoices(ApiCallback<QList<ArtifactChoice>> done) = 0;
    // GET /api/ai/free-usage: what is left of the free use, asked when there are no options (the 404 does not say).
    virtual void freeUsage(ApiCallback<FreeUsage> done) = 0;
    // GET /api/ai/machines: the computers of the person, with their models.
    virtual void listMachines(ApiCallback<MachineList> done) = 0;
    // POST /api/ai/machines/{id}/turns: a message to a model of a computer that is on. Answers with the conversation's id, which
    // `getRequest` follows; 409 with a `code` (machine_offline, model_not_ready, conversation_elsewhere, turn_open, turn_id_reused).
    virtual void sendMachineTurn(const QString &machineId, const MachineTurn &turn, ApiCallback<RequestDto> done) = 0;
    // POST /api/tasks/transcription-requests: a message that is only the link of a YouTube video.
    virtual void requestTranscription(const QString &url, ApiCallback<TranscriptionRequest> done) = 0;
    // GET /api/ai/agents, PATCH /api/ai/agents/{id} {model} and PUT or DELETE /api/ai/router-model: an invalid `model` takes the
    // agent's (or the router's) own model away.
    virtual void personAgents(ApiCallback<PersonAgents> done) = 0;
    virtual void setAgentModel(const QString &agentId, const ModelChoice &model, ApiCallback<Unit> done) = 0;
    virtual void setRouterModel(const ModelChoice &model, ApiCallback<Unit> done) = 0;

    // ---- Threads and tasks of the left bar ----

    // GET /api/threads: the 100 threads with the latest activity (a page of the server), newest first, and, when there
    // are more than those, the ones awaiting review, the reserved and the routines left out of them (100 of each). Only
    // the finished ones stop at the first page. A chat's id is the conversation's: `getRequest`, `cancelRequest` and `moveConversationProject` take it.
    virtual void listThreads(ApiCallback<QList<ThreadItem>> done) = 0;
    // PUT /api/threads/{id}/situation: awaiting_review | reserved | finished. 404 for a thread that is not the user's,
    // 409 for one with a schedule that still stands.
    virtual void setThreadSituation(const QString &id, const QString &situation, ApiCallback<Unit> done) = 0;
    // GET /api/tasks/tracked: every task of the person that has a status, the occurrences of a series one by one.
    virtual void trackedTasks(ApiCallback<QList<TaskItem>> done) = 0;

    // ---- Agenda and artifacts (ticket 262) ----

    // GET /api/tasks?from&to, following `nextCursor` until it is gone: the blocks
    // that touch the window (ISO instants), in the server's order (newest start
    // first). Any failing page fails the whole request.
    virtual void agendaBlocks(const QString &from, const QString &to, ApiCallback<QList<TaskItem>> done) = 0;
    // GET /api/tasks/{id}: the chat/request tasks that created or changed it.
    virtual void taskRequests(const QString &taskId, ApiCallback<QList<TaskRequestRef>> done) = 0;
    // GET /api/artifacts?limit=N: newest first, bodies included.
    virtual void artifacts(int limit, ApiCallback<QList<Artifact>> done) = 0;

    // ---- Right bar (ticket 264) ----

    // GET /api/projects/{id}?taskLimit&artifactLimit.
    virtual void projectDetails(const QString &id, int taskLimit, int artifactLimit,
                                ApiCallback<ProjectDetails> done) = 0;
    // GET /api/artifacts/{id}: one artifact with its markdown body.
    virtual void artifact(const QString &id, ApiCallback<Artifact> done) = 0;

    // ---- Review fixes ----

    // PUT /api/requests/{id}/project {"project": <name or id>}: moves a
    // conversation to another project. 200 either way: `moved` says which.
    virtual void moveConversationProject(const QString &requestId, const QString &project,
                                         ApiCallback<ProjectMove> done) = 0;

    // ---- New chat (ticket 285) ----

    // POST /api/projects {"name"}: 201 with the new project. The name counts without the spaces at
    // its ends, 1 to 60 characters; 409 when the user already has a project with that name (the
    // case does not matter, and `diario` always exists), 400 when it is not valid. The route is
    // not idempotent: reusing a project of the same name is the caller's job (NewChat does it).
    virtual void createProject(const QString &name, ApiCallback<Project> done) = 0;

    // ---- Local chat (ticket 288, ADR 0032) ----

    // PUT /api/requests/local/{sessionId} with the turns of the conversation with this computer's
    // `claude` (an upsert by turn id: sending it again is safe, and a turn the API closed is never
    // reopened). 400 invalid (the first call needs `projectId`), 404 a project that is not the user's,
    // 413 a body above the gateway's ceiling; the answer is the task, and the status the API holds of each turn.
    virtual void reportLocalChat(const QString &sessionId, const LocalChatReport &report,
                                 ApiCallback<LocalChatResult> done) = 0;

    // ---- The person's computer (ticket 526, ADR 0090) ----

    // PUT /api/ai/machines/{machineId}: this computer and the programs it can talk to (an upsert: sending
    // it again is the sign of life, and a removed computer comes back). 400 invalid (a body the API's
    // contract refuses), 409 `machine_limit_reached` for a new one past the person's limit, 401 no session.
    virtual void reportMachine(const QString &machineId, const MachineReport &report,
                               ApiCallback<MachineReportResult> done) = 0;

    // GET /api/ai/machines/{machineId}/orders (ADR 0093): the long poll of the orders the person gave this computer from the web. The
    // answer ends at the first batch of orders or, with none, after about 25 seconds with an empty list (the app calls again at once).
    // An order comes again in every poll until `acceptMachineOrder` confirms it. 404: this computer is not the person's (the app
    // reports it first), 409 and the like: wait and ask again.
    virtual void pollMachineOrders(const QString &machineId, ApiCallback<QList<MachineOrder>> done) = 0;
    // POST /api/ai/machines/{machineId}/orders/{orderId}/accept: the API's "yes", and only then the app runs the order. Asking again
    // for an order already accepted repeats the "yes". `accepted:false` says why: expired, cancelled, unknown.
    virtual void acceptMachineOrder(const QString &machineId, qint64 orderId, ApiCallback<MachineOrderAcceptance> done) = 0;
    // POST /api/ai/machines/{machineId}/folders/{requestId}/answer (ADR 0098): what this computer has to say to a folder request that came
    // in the poll. It comes again in every poll until this answer, or until the person stops waiting (15 s): 404 then, nothing to do.
    virtual void answerMachineFolder(const QString &machineId, const QString &requestId, const MachineFolderAnswer &answer,
                                     ApiCallback<Unit> done) = 0;

    // ---- Project mark (ticket 298, ADR 0034) ----

    // GET /api/projects/mark-catalog: the glyphs, categories and colours of the project mark, the
    // same for everybody. With the `version` of a copy already held the read is conditional
    // (`If-None-Match`) and a 304 comes back as `notModified`.
    virtual void markCatalog(const QString &version, ApiCallback<MarkCatalogAnswer> done) = 0;

signals:
    // The refresh token was refused: the session is gone and the user signs in
    // again. (Not emitted for a refresh that failed on the network.)
    void sessionExpired();

protected:
    RenewalSink m_renewalSink;
};

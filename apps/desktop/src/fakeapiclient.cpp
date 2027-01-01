#include "fakeapiclient.h"

#include <QUuid>
#include <QDateTime>
#include <QJsonArray>
#include <algorithm>

FakeApiClient::FakeApiClient(const QString &baseUrl, QObject *parent)
    : ApiClient(parent), m_baseUrl(normaliseBaseUrl(baseUrl)) {
    m_user = {"01FAKEUSER00000000000000", "admin@admin.com", "Admin"};
    m_password = "fake-password";
}

void FakeApiClient::setAccount(const UserInfo &user, const QString &password) {
    m_user = user;
    m_password = password;
}

void FakeApiClient::holdReplies(bool hold) {
    m_hold = hold;
    if (hold)
        return;
    const auto held = std::move(m_held);
    m_held.clear();
    for (const auto &reply : held)
        QTimer::singleShot(0, this, reply);
}

void FakeApiClient::failNext(const QString &method, const ApiError &error, int times) {
    if (times == 0)
        m_failures.remove(method);
    else
        m_failures.insert(method, {error, times});
}

int FakeApiClient::callCount(const QString &method) const {
    int count = 0;
    for (const Call &call : m_calls)
        count += call.method == method;
    return count;
}

std::optional<ApiError> FakeApiClient::takeFailure(const QString &method) {
    auto it = m_failures.find(method);
    if (it == m_failures.end())
        return std::nullopt;
    const ApiError error = it->first;
    if (it->second > 0 && --it->second == 0)
        m_failures.erase(it);
    return error;
}

void FakeApiClient::deliver(std::function<void()> reply) {
    if (m_hold)
        m_held << std::move(reply);
    else
        QTimer::singleShot(0, this, std::move(reply));
}

void FakeApiClient::simulateRenewal(const QString &access, const QString &refresh) {
    m_session.accessToken = access;
    m_session.refreshToken = refresh;
    if (m_renewalSink)
        m_renewalSink(m_session, [] {});
}

void FakeApiClient::simulateExpiry() {
    m_session = SessionRecord();
    emit sessionExpired();
}

void FakeApiClient::login(const QString &email, const QString &password, ApiCallback<SessionRecord> done) {
    // The password is never recorded.
    respond<SessionRecord>("login", {{"email", email}}, std::move(done), [this, email, password] {
        ApiReply<SessionRecord> reply;
        if (email != m_user.email || password != m_password) {
            reply.error = {ApiError::Unauthorized, 401, 0, {}};
            return reply;
        }
        ++m_tokens;
        reply.value = {"fake-access-" + QString::number(m_tokens), "fake-refresh-" + QString::number(m_tokens),
                       m_user.userId, m_user.email, m_user.name, m_baseUrl};
        m_session = reply.value;
        return reply;
    });
}

void FakeApiClient::me(ApiCallback<UserInfo> done) {
    answer<UserInfo>("me", {}, std::move(done), [this] { return m_user; });
}

void FakeApiClient::logout(ApiCallback<Unit> done) {
    m_session = SessionRecord();
    answer<Unit>("logout", {}, std::move(done), [] { return Unit(); });
}

void FakeApiClient::listProjects(ApiCallback<QList<Project>> done) {
    answer<QList<Project>>("listProjects", {}, std::move(done), [this] { return m_projects; });
}

void FakeApiClient::markCatalog(const QString &version, ApiCallback<MarkCatalogAnswer> done) {
    respond<MarkCatalogAnswer>("markCatalog", {{"version", version}}, std::move(done), [this, version] {
        ApiReply<MarkCatalogAnswer> reply;
        if (m_markCatalog.isEmpty())
            reply.error = {ApiError::NotFound, 404, 0, {}};
        else if (version == m_markCatalog.value("version").toString())
            reply.value.notModified = true;
        else
            reply.value.catalog = m_markCatalog;
        return reply;
    });
}

// ---- Chat (ticket 263) ----

void FakeApiClient::setRequests(const QList<RequestDto> &requests) {
    m_requests = requests;
}

RequestDto FakeApiClient::request(const QString &id) const {
    for (const RequestDto &request : m_requests)
        if (request.id == id)
            return request;
    return {};
}

void FakeApiClient::finishRequest(const QString &id, const QString &message, const QList<TraceEntry> &entries,
                                  const QList<TurnEntity> &entities) {
    for (RequestDto &request : m_requests) {
        if (request.id != id || request.turns.isEmpty())
            continue;
        Turn &turn = request.turns.last();
        turn.status = "completed";
        turn.message = message;
        turn.finishedAt = QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
        turn.traceStatus = "done";
        turn.traceEntries = entries;
        turn.entities = entities;
        turn.answeredBy = {"anthropic", "claude-haiku-5-5"};
        request.status = "completed";
        request.message = message;
        request.turnId = turn.id;
    }
}

void FakeApiClient::sendRequest(const SendRequest &send, ApiCallback<RequestDto> done) {
    QVariantMap args{{"route", send.route},       {"userId", send.userId},
                     {"text", send.text},         {"sessionId", send.sessionId},
                     {"clientMessageId", send.clientMessageId}, {"projectId", send.projectId}};
    if (send.model.isValid())
        args.insert("model", send.model.toVariant());
    if (send.allowSensitive)
        args.insert("allowSensitive", true);
    if (!send.contextScreen.isEmpty())
        args.insert("context", QVariantMap{{"screen", send.contextScreen}, {"entityId", send.contextEntityId}});
    respond<RequestDto>("sendRequest", args, std::move(done), [this, send] {
        ApiReply<RequestDto> reply;
        if (send.route == "model" && !m_modelOptions.isValid()) {
            reply.error = {ApiError::NotFound, 404, 0, {}};
            return reply;
        }
        // A message sent twice with the same id is the same message.
        for (const RequestDto &existing : m_requests)
            for (const Turn &turn : existing.turns)
                if (turn.id == send.clientMessageId && !send.clientMessageId.isEmpty()) {
                    reply.value = existing;
                    return reply;
                }
        RequestDto *target = nullptr;
        for (RequestDto &existing : m_requests)
            if (!send.sessionId.isEmpty() && existing.id == send.sessionId && existing.route == send.route)
                target = &existing;
        if (!target) {
            RequestDto created;
            created.id = QStringLiteral("01FAKECHAT%1").arg(++m_requestCount, 6, 10, QChar('0'));
            created.kind = "chat";
            created.route = send.route;
            created.title = send.text.left(60);
            created.project = m_projects.isEmpty() ? Project{"01FAKEPROJECT", "diario", true, "wave", -1}
                                                   : m_projects.first();
            // The project the message asked for (without one the server uses `diario`).
            for (const Project &candidate : std::as_const(m_projects))
                if (!send.projectId.isEmpty() && candidate.id == send.projectId)
                    created.project = candidate;
            m_requests << created;
            target = &m_requests.last();
        }
        Turn turn;
        turn.id = send.clientMessageId;
        turn.route = send.route;
        turn.status = "running";
        turn.text = send.text;
        turn.createdAt = QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
        target->turns << turn;
        target->status = "running";
        target->text = send.text;
        target->turnId = turn.id;
        if (send.model.isValid())
            target->model = send.model;
        // The Assistente route hands back just the id.
        if (send.route == "steps") {
            reply.value.id = target->id;
            return reply;
        }
        reply.value = *target;
        return reply;
    });
}

void FakeApiClient::getRequest(const QString &id, ApiCallback<RequestDto> done) {
    respond<RequestDto>("getRequest", {{"id", id}}, std::move(done), [this, id] {
        ApiReply<RequestDto> reply;
        reply.value = request(id);
        if (!reply.value.isValid())
            reply.error = {ApiError::NotFound, 404, 0, {}};
        return reply;
    });
}

void FakeApiClient::cancelRequest(const QString &id, ApiCallback<RequestDto> done) {
    respond<RequestDto>("cancelRequest", {{"id", id}}, std::move(done), [this, id] {
        ApiReply<RequestDto> reply;
        for (RequestDto &request : m_requests) {
            if (request.id != id)
                continue;
            if (request.isOpen() && !request.turns.isEmpty()) {
                Turn &turn = request.turns.last();
                turn.status = "cancelled";
                turn.errorCode = "cancelled";
                turn.finishedAt = QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
                request.status = "cancelled";
            }
            reply.value = request;
            return reply;
        }
        reply.error = {ApiError::NotFound, 404, 0, {}};
        return reply;
    });
}

void FakeApiClient::modelOptions(ApiCallback<ModelOptions> done) {
    respond<ModelOptions>("modelOptions", {}, std::move(done), [this] {
        ApiReply<ModelOptions> reply;
        if (m_modelOptions.isValid())
            reply.value = m_modelOptions;
        else
            reply.error = {ApiError::NotFound, 404, 0, {}};
        return reply;
    });
}

void FakeApiClient::freeUsage(ApiCallback<FreeUsage> done) {
    answer<FreeUsage>("freeUsage", {}, std::move(done), [this] { return m_freeUsage; });
}

void FakeApiClient::listMachines(ApiCallback<MachineList> done) {
    answer<MachineList>("listMachines", {}, std::move(done), [this] { return m_machines; });
}

void FakeApiClient::sendMachineTurn(const QString &machineId, const MachineTurn &turn, ApiCallback<RequestDto> done) {
    QVariantMap args = turn.toJson().toVariantMap();
    args.insert("machineId", machineId);
    respond<RequestDto>("sendMachineTurn", args, std::move(done), [this, machineId, turn] {
        ApiReply<RequestDto> reply;
        const auto refuse = [&reply](const char *code, const QString &text) {
            reply.error = {ApiError::Conflict, 409, 0, text, QString::fromLatin1(code)};
            return reply;
        };
        const MachineInfo *machine = nullptr;
        for (const MachineInfo &candidate : std::as_const(m_machines.machines))
            if (candidate.id == machineId)
                machine = &candidate;
        if (!machine) {
            reply.error = {ApiError::NotFound, 404, 0, {}, {}};
            return reply;
        }
        if (!machine->online)
            return refuse("machine_offline", "Esse computador está desligado. Abra o app dele e tente de novo.");
        QString name;
        for (const MachineModelInfo &model : machine->models)
            if (model.id == turn.modelId && model.state == "ready")
                name = model.name;
        if (name.isEmpty())
            return refuse("model_not_ready", "Esse modelo não está baixado nesse computador.");
        RequestDto *target = nullptr;
        for (RequestDto &existing : m_requests)
            if (!turn.sessionId.isEmpty() && existing.id == turn.sessionId)
                target = &existing;
        if (target && target->machineId != machineId)
            return refuse("conversation_elsewhere", "Essa conversa só continua no computador em que ela começou.");
        if (!target) {
            RequestDto created;
            created.id = turn.id;
            created.kind = "chat";
            created.route = "local";
            created.title = turn.message.left(60);
            created.localProgram = "local-model";
            created.localSessionId = QUuid::createUuid().toString(QUuid::WithoutBraces);
            created.machineId = machineId;
            created.machineOnline = true;
            for (const Project &project : std::as_const(m_projects))
                if (project.id == turn.projectId)
                    created.project = project;
            m_requests << created;
            target = &m_requests.last();
        }
        Turn asked;
        asked.id = turn.id;
        asked.route = "local";
        asked.status = "running";
        asked.text = turn.message;
        asked.createdAt = QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
        target->turns << asked;
        target->status = "running";
        target->text = turn.message;
        target->turnId = asked.id;
        target->localModel = name;
        MachineOrder order;
        order.kind = "turn";
        order.turnId = turn.id;
        order.sessionId = target->localSessionId;
        order.modelId = turn.modelId;
        order.message = turn.message;
        order.projectId = target->project.id;
        order.resume = !turn.sessionId.isEmpty();
        pushOrder(order);
        reply.value.id = target->id; // the answer is only the ids
        return reply;
    });
}

void FakeApiClient::requestTranscription(const QString &url, ApiCallback<TranscriptionRequest> done) {
    const bool again = m_transcriptions.contains(url);
    respond<TranscriptionRequest>("requestTranscription", {{"url", url}}, std::move(done), [this, url, again] {
        if (!again)
            m_transcriptions << url;
        return ApiReply<TranscriptionRequest>{{}, {!again, "01FAKEDAILYREADING"}};
    });
}

void FakeApiClient::personAgents(ApiCallback<PersonAgents> done) {
    answer<PersonAgents>("personAgents", {}, std::move(done), [this] { return m_personAgents; });
}

void FakeApiClient::setAgentModel(const QString &agentId, const ModelChoice &model, ApiCallback<Unit> done) {
    respond<Unit>("setAgentModel", {{"agentId", agentId}, {"model", model.toVariant()}}, std::move(done), [this, agentId, model] {
        for (PersonAgent &agent : m_personAgents.agents)
            if (agent.id == agentId)
                agent.model = model;
        return ApiReply<Unit>{};
    });
}

void FakeApiClient::setRouterModel(const ModelChoice &model, ApiCallback<Unit> done) {
    respond<Unit>("setRouterModel", {{"model", model.toVariant()}}, std::move(done), [this, model] {
        m_personAgents.router = model;
        return ApiReply<Unit>{};
    });
}

void FakeApiClient::listArtifactChoices(ApiCallback<QList<ArtifactChoice>> done) {
    answer<QList<ArtifactChoice>>("listArtifactChoices", {}, std::move(done), [this] { return m_artifactChoices; });
}

// ---- Threads and tasks of the left bar ----

QList<ThreadItem> FakeApiClient::threads() const {
    QList<ThreadItem> threads = m_threads;
    for (const RequestDto &request : m_requests) {
        if (std::any_of(m_threads.cbegin(), m_threads.cend(), [&request](const ThreadItem &t) { return t.id == request.id; }))
            continue;
        ThreadItem thread;
        thread.id = request.id;
        thread.kind = request.route == "local" ? "local" : "chat";
        thread.title = request.title;
        thread.situation = m_situations.value(request.id, thread.situation);
        thread.status = request.status;
        thread.projectId = request.project.id;
        thread.localProgram = request.localProgram;
        thread.startedAt = !request.createdAt.isEmpty() || request.turns.isEmpty() ? request.createdAt : request.turns.last().createdAt;
        thread.updatedAt = !request.updatedAt.isEmpty() ? request.updatedAt : thread.startedAt;
        threads << thread;
    }
    return threads;
}

QString FakeApiClient::situationOf(const QString &id) const {
    for (const ThreadItem &thread : threads())
        if (thread.id == id)
            return thread.situation;
    return {};
}

void FakeApiClient::listThreads(ApiCallback<QList<ThreadItem>> done) {
    answer<QList<ThreadItem>>("listThreads", {}, std::move(done), [this] { return threads(); });
}

void FakeApiClient::setThreadSituation(const QString &id, const QString &situation, ApiCallback<Unit> done) {
    respond<Unit>("setThreadSituation", {{"id", id}, {"situation", situation}}, std::move(done), [this, id, situation] {
        ApiReply<Unit> reply;
        if (situationOf(id).isEmpty()) {
            reply.error = {ApiError::NotFound, 404, 0, {}};
            return reply;
        }
        for (ThreadItem &thread : m_threads)
            if (thread.id == id) {
                if (thread.scheduled)
                    reply.error = {ApiError::Conflict, 409, 0, "A scheduled thread takes no situation change"};
                else
                    thread.situation = situation;
                return reply;
            }
        m_situations.insert(id, situation);
        return reply;
    });
}

void FakeApiClient::trackedTasks(ApiCallback<QList<TaskItem>> done) {
    answer<QList<TaskItem>>("trackedTasks", {}, std::move(done), [this] { return m_trackedTasks; });
}

// ---- Agenda and artifacts (ticket 262) ----

void FakeApiClient::agendaBlocks(const QString &from, const QString &to, ApiCallback<QList<TaskItem>> done) {
    answer<QList<TaskItem>>("agendaBlocks", {{"from", from}, {"to", to}}, std::move(done), [this, from, to] {
        const QDateTime start = QDateTime::fromString(from, Qt::ISODateWithMs);
        const QDateTime end = QDateTime::fromString(to, Qt::ISODateWithMs);
        QList<TaskItem> blocks;
        for (const TaskItem &block : m_agenda) {
            const QDateTime began = QDateTime::fromString(block.startedAt, Qt::ISODateWithMs);
            const QDateTime finished = block.estimatedFinishAt.isEmpty()
                                           ? began
                                           : QDateTime::fromString(block.estimatedFinishAt, Qt::ISODateWithMs);
            if (began <= end && finished >= start)
                blocks << block;
        }
        // The server's order: newest start first.
        std::stable_sort(blocks.begin(), blocks.end(), [](const TaskItem &a, const TaskItem &b) {
            return a.startedAt > b.startedAt;
        });
        return blocks;
    });
}

void FakeApiClient::taskRequests(const QString &taskId, ApiCallback<QList<TaskRequestRef>> done) {
    answer<QList<TaskRequestRef>>("taskRequests", {{"id", taskId}}, std::move(done),
                                  [this, taskId] { return m_taskRequests.value(taskId); });
}

void FakeApiClient::artifacts(int limit, ApiCallback<QList<Artifact>> done) {
    answer<QList<Artifact>>("artifacts", {{"limit", limit}}, std::move(done),
                            [this, limit] { return m_artifacts.mid(0, limit); });
}

// ---- Right bar (ticket 264) ----

void FakeApiClient::projectDetails(const QString &id, int taskLimit, int artifactLimit, ApiCallback<ProjectDetails> done) {
    respond<ProjectDetails>("projectDetails", {{"id", id}, {"taskLimit", taskLimit}, {"artifactLimit", artifactLimit}},
                            std::move(done), [this, id] {
                                ApiReply<ProjectDetails> reply;
                                if (m_projectDetails.contains(id))
                                    reply.value = m_projectDetails.value(id);
                                else
                                    reply.error = {ApiError::NotFound, 404, 0, {}};
                                return reply;
                            });
}

void FakeApiClient::artifact(const QString &id, ApiCallback<Artifact> done) {
    respond<Artifact>("artifact", {{"id", id}}, std::move(done), [this, id] {
        ApiReply<Artifact> reply;
        reply.error = {ApiError::NotFound, 404, 0, {}};
        for (const Artifact &candidate : m_artifacts)
            if (candidate.id == id) {
                reply.value = candidate;
                reply.error = {};
            }
        return reply;
    });
}

// ---- Review fixes ----

void FakeApiClient::moveConversationProject(const QString &requestId, const QString &project,
                                            ApiCallback<ProjectMove> done) {
    respond<ProjectMove>("moveConversationProject", {{"id", requestId}, {"project", project}}, std::move(done),
                         [this, requestId, project] {
        ApiReply<ProjectMove> reply;
        RequestDto *target = nullptr;
        for (RequestDto &request : m_requests)
            if (request.id == requestId)
                target = &request;
        if (!target) {
            reply.error = {ApiError::NotFound, 404, 0, {}};
            return reply;
        }
        for (const Project &candidate : std::as_const(m_projects))
            if (candidate.id == project || candidate.name.compare(project, Qt::CaseInsensitive) == 0) {
                target->project = candidate;
                reply.value.moved = true;
                reply.value.project = candidate;
                reply.value.message = "Moved to " + candidate.name + ".";
                return reply;
            }
        reply.value.projects = m_projects;
        reply.value.message = "No project matches that name.";
        return reply;
    });
}

// ---- Local chat (ticket 288) ----

LocalChatResult FakeApiClient::applyLocalReport(const QString &sessionId, const LocalChatReport &report, ApiError *error) {
    LocalChatResult result;
    const auto refuse = [error](ApiError::Kind kind, int status, const QString &message) {
        *error = {kind, status, 0, message};
        return LocalChatResult();
    };
    if (report.turns.isEmpty() || report.turns.size() > 8)
        return refuse(ApiError::Invalid, 400, "1 to 8 turns");
    if (report.program.isEmpty())
        return refuse(ApiError::Invalid, 400, "program is required");
    // The API's rule (ADR 0093): the program `local-model` says which computer it is, no other program does.
    if ((report.program == QLatin1String("local-model")) != !report.machineId.isEmpty())
        return refuse(ApiError::Invalid, 400, "machineId is for the program local-model, and required there");
    RequestDto *chat = nullptr;
    for (RequestDto &existing : m_requests)
        if (existing.route == "local" && existing.localProgram == report.program && existing.localSessionId == sessionId)
            chat = &existing;
    if (!chat) {
        if (report.projectId.isEmpty())
            return refuse(ApiError::Invalid, 400, "projectId is required on the first call");
        Project project;
        for (const Project &candidate : std::as_const(m_projects))
            if (candidate.id == report.projectId)
                project = candidate;
        if (project.id.isEmpty())
            return refuse(ApiError::NotFound, 404, "Project not found");
        RequestDto created;
        created.id = QStringLiteral("01FAKELOCAL%1").arg(++m_localCount, 6, 10, QChar('0'));
        created.kind = "chat";
        created.route = "local";
        created.localProgram = report.program;
        created.localSessionId = sessionId;
        created.project = project;
        // The name the person gave, else the server's own title of the first message.
        created.title = !report.title.isEmpty() ? report.title : report.turns.first().message.left(60);
        m_requests << created;
        chat = &m_requests.last();
        m_localTasks.insert(sessionId, created.id);
        result.created = true;
    }
    for (const LocalTurnReport &sent : report.turns) {
        Turn *turn = nullptr;
        for (Turn &existing : chat->turns)
            if (existing.id == sent.id)
                turn = &existing;
        if (!turn) {
            // A turn behind an open one: the open one died without saying so.
            for (Turn &open : chat->turns)
                if (!isFinalLocalStatus(open.status)) {
                    open.status = "interrupted";
                    open.finishedAt = QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
                }
            Turn created;
            created.id = sent.id;
            created.route = "local";
            created.status = "preparing";
            created.text = sent.message;
            created.createdAt = !sent.startedAt.isEmpty() ? sent.startedAt : QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
            chat->turns << created;
            turn = &chat->turns.last();
        }
        if (!isFinalLocalStatus(turn->status)) {
            turn->text = sent.message; // an open turn takes the message as it is now
            turn->status = sent.status;
            if (sent.isFinal()) {
                turn->message = sent.answer;
                turn->finishedAt = !sent.finishedAt.isEmpty() ? sent.finishedAt : QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
                turn->answeredBy = {"anthropic", sent.model};
            }
        }
        result.turns << LocalChatResult::Turn{sent.id, turn->status};
    }
    const Turn &last = chat->turns.last();
    chat->status = last.status;
    chat->turnId = last.id;
    chat->message = last.message;
    // No task behind it (S24): the list reads the conversation itself, through `listThreads`.
    result.taskId = chat->id;
    return result;
}

void FakeApiClient::reportLocalChat(const QString &sessionId, const LocalChatReport &report, ApiCallback<LocalChatResult> done) {
    m_localReports << LocalReport{sessionId, report};
    respond<LocalChatResult>("reportLocalChat", {{"sessionId", sessionId}, {"body", report.toJson().toVariantMap()}}, std::move(done),
                             [this, sessionId, report] {
                                 ApiReply<LocalChatResult> reply;
                                 reply.value = applyLocalReport(sessionId, report, &reply.error);
                                 return reply;
                             });
}

void FakeApiClient::reportMachine(const QString &machineId, const MachineReport &report, ApiCallback<MachineReportResult> done) {
    m_machineReports << MachineCall{machineId, report};
    answer<MachineReportResult>("reportMachine", {{"machineId", machineId}, {"body", report.toJson().toVariantMap()}},
                                std::move(done), [this, machineId, handled = report.handledRequestId] {
                                    m_machineRequests.removeIf([handled](const MachineModelRequest &request) { return request.id <= handled; });
                                    return MachineReportResult{machineId, true, m_machineRequests};
                                });
}

qint64 FakeApiClient::pushOrder(MachineOrder order) {
    order.id = ++m_lastOrderId;
    m_orders << order;
    m_orderStates.insert(order.id, QStringLiteral("pending"));
    return order.id;
}

void FakeApiClient::setOrderState(qint64 id, const QString &state) {
    if (m_orderStates.contains(id) && m_orderStates.value(id) == QLatin1String("pending"))
        m_orderStates.insert(id, state);
}

QList<MachineOrder> FakeApiClient::pendingOrders() const {
    QList<MachineOrder> pending = m_folderRequests;
    for (const MachineOrder &order : m_orders)
        if (m_orderStates.value(order.id) == QLatin1String("pending"))
            pending << order;
    return pending;
}

void FakeApiClient::pollMachineOrders(const QString &machineId, ApiCallback<QList<MachineOrder>> done) {
    m_calls << Call{"pollMachineOrders", {{"machineId", machineId}}};
    if (const auto error = takeFailure("pollMachineOrders")) {
        ApiReply<QList<MachineOrder>> reply;
        reply.error = *error;
        deliver([done = std::move(done), reply] { done(reply); });
        return;
    }
    if (const QList<MachineOrder> pending = pendingOrders(); !pending.isEmpty()) {
        ApiReply<QList<MachineOrder>> reply;
        reply.value = pending;
        deliver([done = std::move(done), reply] { done(reply); });
        return;
    }
    // Nothing yet: the real server holds the call; an order that comes meanwhile is answered by the first look after the wait.
    QTimer::singleShot(m_orderWaitMs, this, [this, done = std::move(done)] {
        ApiReply<QList<MachineOrder>> reply;
        reply.value = pendingOrders();
        deliver([done, reply] { done(reply); });
    });
}

void FakeApiClient::acceptMachineOrder(const QString &machineId, qint64 orderId, ApiCallback<MachineOrderAcceptance> done) {
    answer<MachineOrderAcceptance>("acceptMachineOrder", {{"machineId", machineId}, {"orderId", orderId}}, std::move(done), [this, orderId] {
        const QString state = m_orderStates.value(orderId, QStringLiteral("unknown"));
        if (state == QLatin1String("pending"))
            m_orderStates.insert(orderId, QStringLiteral("accepted"));
        if (state == QLatin1String("pending") || state == QLatin1String("accepted"))
            return MachineOrderAcceptance{true, {}};
        return MachineOrderAcceptance{false, state};
    });
}

void FakeApiClient::forgetFolderRequest(const QString &requestId) {
    m_folderRequests.removeIf([&requestId](const MachineOrder &order) { return order.requestId == requestId; });
}

std::optional<QJsonObject> FakeApiClient::folderAnswer(const QString &requestId) const {
    return m_folderAnswers.contains(requestId) ? std::optional(m_folderAnswers.value(requestId)) : std::nullopt;
}

void FakeApiClient::answerMachineFolder(const QString &machineId, const QString &requestId, const MachineFolderAnswer &answer,
                                        ApiCallback<Unit> done) {
    respond<Unit>("answerMachineFolder", {{"machineId", machineId}, {"requestId", requestId}, {"body", answer.toJson().toVariantMap()}},
                  std::move(done), [this, requestId, answer]() -> ApiReply<Unit> {
                      const bool waiting = std::any_of(m_folderRequests.cbegin(), m_folderRequests.cend(),
                                                       [&](const MachineOrder &order) { return order.requestId == requestId; });
                      if (!waiting)
                          return {ApiError{ApiError::NotFound, 404, 0, "nobody waits"}, {}};
                      forgetFolderRequest(requestId);
                      m_folderAnswers.insert(requestId, answer.toJson());
                      return {};
                  });
}

QStringList FakeApiClient::localTurnStatuses(const QString &sessionId) const {
    QStringList statuses;
    for (const RequestDto &chat : m_requests)
        if (chat.route == "local" && chat.localSessionId == sessionId)
            for (const Turn &turn : chat.turns)
                statuses << turn.id + ":" + turn.status;
    return statuses;
}

QStringList FakeApiClient::localTurnTexts(const QString &sessionId) const {
    QStringList texts;
    for (const RequestDto &chat : m_requests)
        if (chat.route == "local" && chat.localSessionId == sessionId)
            for (const Turn &turn : chat.turns)
                texts << turn.text;
    return texts;
}

void FakeApiClient::seedLocalChat(const QString &sessionId, const Project &project, const QList<LocalTurnReport> &turns,
                                  const QString &program) {
    bool known = false;
    for (const Project &candidate : std::as_const(m_projects))
        known = known || candidate.id == project.id;
    if (!known)
        m_projects << project;
    LocalChatReport report;
    report.program = program;
    report.projectId = project.id;
    if (program == QLatin1String("local-model"))
        report.machineId = QStringLiteral("00000000-0000-4000-8000-0000000000bb"); // another computer of the person, say
    report.turns = turns;
    ApiError error;
    applyLocalReport(sessionId, report, &error);
}

void FakeApiClient::renameThread(const QString &id, const QString &name) {
    for (ThreadItem &thread : m_threads)
        if (thread.id == id)
            thread.title = name;
    for (RequestDto &request : m_requests)
        if (request.id == id)
            request.title = name;
}

// ---- New chat (ticket 285) ----

void FakeApiClient::createProject(const QString &name, ApiCallback<Project> done) {
    respond<Project>("createProject", {{"name", name}}, std::move(done), [this, name] {
        ApiReply<Project> reply;
        const QString trimmed = name.trimmed();
        const qsizetype length = trimmed.toUcs4().size();
        if (length < 1 || length > 60) {
            reply.error = {ApiError::Invalid, 400, 0, "Invalid project name"};
            return reply;
        }
        bool taken = trimmed.compare("diario", Qt::CaseInsensitive) == 0;
        for (const Project &existing : std::as_const(m_projects))
            taken = taken || existing.name.compare(trimmed, Qt::CaseInsensitive) == 0;
        if (taken) {
            reply.error = {ApiError::Conflict, 409, 0, "Project already exists: " + trimmed};
            return reply;
        }
        reply.value = {QStringLiteral("01FAKEPROJ%1").arg(m_projects.size() + 1, 6, 10, QChar('0')), trimmed, false};
        // Born with a mark, as on the server: the first glyph of its catalog (none without one).
        reply.value.glyph = m_markCatalog.value("glyphs").toArray().at(0).toObject().value("id").toString();
        reply.value.hue = reply.value.glyph.isEmpty() ? -1 : 92;
        m_projects << reply.value;
        return reply;
    });
}

#include "httpapiclient.h"

#include <QJsonArray>
#include <QJsonObject>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QSet>
#include <QTimer>
#include <QUrl>

HttpApiClient::HttpApiClient(const QString &baseUrl, QObject *parent)
    : ApiClient(parent), m_baseUrl(normaliseBaseUrl(baseUrl)) {
    // A redirect elsewhere would take the password or the bearer with it, maybe in clear.
    m_net.setRedirectPolicy(QNetworkRequest::SameOriginRedirectPolicy);
}

void HttpApiClient::send(const QByteArray &method, const QString &path, const QJsonValue &body, const QString &token,
                         std::function<void(const Raw &)> done, const QByteArray &ifNoneMatch, int timeoutMs) {
    // Session refuses such an address before asking for anything; this is what no caller gets around.
    if (!serverUrlAllowed(m_baseUrl)) {
        QTimer::singleShot(0, this, [done = std::move(done)] {
            Raw raw;
            raw.network = true;
            raw.message = QStringLiteral("Refused server address");
            done(raw);
        });
        return;
    }
    QNetworkRequest request(QUrl(m_baseUrl + path));
    request.setTransferTimeout(timeoutMs);
    if (!token.isEmpty())
        request.setRawHeader("Authorization", "Bearer " + token.toUtf8());
    if (!ifNoneMatch.isEmpty())
        request.setRawHeader("If-None-Match", ifNoneMatch);
    QByteArray payload;
    if (!body.isNull() && !body.isUndefined()) {
        request.setHeader(QNetworkRequest::ContentTypeHeader, "application/json");
        payload = QJsonDocument(body.toObject()).toJson(QJsonDocument::Compact);
    }
    QNetworkReply *reply = m_net.sendCustomRequest(request, method, payload);
    connect(reply, &QNetworkReply::finished, this, [reply, done = std::move(done)] {
        Raw raw;
        raw.status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        raw.body = reply->readAll();
        raw.retryAfter = reply->rawHeader("Retry-After");
        raw.network = raw.status == 0;
        raw.message = reply->errorString();
        reply->deleteLater();
        done(raw);
    });
}

// The server's own "error" text, when it sent one.
static QString serverMessage(const QByteArray &body) {
    return QJsonDocument::fromJson(body).object().value("error").toString();
}

static QString serverCode(const QByteArray &body) {
    return QJsonDocument::fromJson(body).object().value("code").toString();
}

ApiError HttpApiClient::errorFor(const Raw &raw) {
    ApiError error;
    error.status = raw.status;
    error.message = serverMessage(raw.body);
    error.code = serverCode(raw.body);
    if (raw.network) {
        error.kind = ApiError::Network;
        error.message = raw.message;
    } else if (raw.status >= 200 && raw.status < 300) {
        error.kind = ApiError::None;
    } else if (raw.status == 401) {
        error.kind = ApiError::Unauthorized;
    } else if (raw.status == 403) {
        error.kind = ApiError::Forbidden;
    } else if (raw.status == 404) {
        error.kind = ApiError::NotFound;
    } else if (raw.status == 409) {
        error.kind = ApiError::Conflict;
    } else if (raw.status == 429) {
        error.kind = ApiError::RateLimited;
        error.retryAfterSeconds = raw.retryAfter.trimmed().toInt();
    } else if (raw.status >= 400 && raw.status < 500) {
        error.kind = ApiError::Invalid;
    } else {
        error.kind = ApiError::Unavailable;
    }
    return error;
}

HttpApiClient::Result HttpApiClient::resultFor(const Raw &raw) {
    Result result;
    result.error = errorFor(raw);
    if (result.error.ok()) {
        result.json = QJsonDocument::fromJson(raw.body);
        result.body = raw.body;
    }
    return result;
}

void HttpApiClient::call(const QByteArray &method, const QString &path, const QJsonValue &body,
                         std::function<void(const Result &)> done, const QByteArray &ifNoneMatch, int timeoutMs) {
    authed(method, path, body, 0, std::move(done), ifNoneMatch, timeoutMs);
}

void HttpApiClient::authed(const QByteArray &method, const QString &path, const QJsonValue &body, int attempt,
                           std::function<void(const Result &)> done, const QByteArray &ifNoneMatch, int timeoutMs) {
    const QString token = m_session.accessToken;
    send(
        method, path, body, token,
        [=](const Raw &raw) {
            if (raw.status == 401 && attempt == 0 && m_session.isValid()) {
                renew(token, [=](const ApiError &error) {
                    if (!error.ok()) {
                        done(Result{error, {}});
                        return;
                    }
                    authed(method, path, body, 1, done, ifNoneMatch, timeoutMs);
                });
                return;
            }
            done(resultFor(raw));
        },
        ifNoneMatch, timeoutMs);
}

// Renews the token pair once for everybody who got a 401. A caller whose
// rejected token is no longer the stored one was renewed meanwhile and just
// retries.
void HttpApiClient::renew(const QString &rejectedToken, std::function<void(const ApiError &)> done) {
    if (!m_session.accessToken.isEmpty() && m_session.accessToken != rejectedToken) {
        done({});
        return;
    }
    m_waiting << std::move(done);
    if (m_refreshing)
        return;
    m_refreshing = true;
    send("POST", "/auth/token/refresh", QJsonObject{{"refreshToken", m_session.refreshToken}}, {},
         [this](const Raw &raw) {
             if (raw.status >= 200 && raw.status < 300) {
                 const QJsonObject pair = QJsonDocument::fromJson(raw.body).object();
                 if (!pair.value("accessToken").toString().isEmpty()
                     && !pair.value("refreshToken").toString().isEmpty()) {
                     m_session.accessToken = pair.value("accessToken").toString();
                     m_session.refreshToken = pair.value("refreshToken").toString();
                     // Stored before anybody retries: the old refresh token is
                     // already spent.
                     if (m_renewalSink)
                         m_renewalSink(m_session, [this] { finishRefresh({}); });
                     else
                         finishRefresh({});
                     return;
                 }
                 finishRefresh({ApiError::Unavailable, raw.status, 0, {}});
                 return;
             }
             const ApiError error = errorFor(raw);
             if (raw.status >= 400 && raw.status < 500 && raw.status != 429) {
                 // The refresh token itself was refused: the session is over.
                 m_session = SessionRecord();
                 finishRefresh({ApiError::Unauthorized, raw.status, 0, error.message});
                 emit sessionExpired();
                 return;
             }
             // The server or the network failed, which says nothing about the
             // session: keep it and let the next call try again.
             finishRefresh(error.kind == ApiError::Network ? error
                                                           : ApiError{ApiError::Unavailable, raw.status, 0, error.message});
         });
}

void HttpApiClient::finishRefresh(const ApiError &error) {
    m_refreshing = false;
    const auto waiting = std::move(m_waiting);
    m_waiting.clear();
    for (const auto &done : waiting)
        done(error);
}

void HttpApiClient::login(const QString &email, const QString &password, ApiCallback<SessionRecord> done) {
    send("POST", "/auth/login", QJsonObject{{"email", email}, {"password", password}}, {},
         [this, done](const Raw &raw) {
             if (raw.status < 200 || raw.status >= 300) {
                 ApiError error = errorFor(raw);
                 // The auth never says which field was wrong: any other 4xx is
                 // "wrong credentials".
                 if (error.kind == ApiError::Invalid || error.kind == ApiError::Forbidden)
                     error.kind = ApiError::Unauthorized;
                 done({error, {}});
                 return;
             }
             const QJsonObject pair = QJsonDocument::fromJson(raw.body).object();
             SessionRecord record;
             record.accessToken = pair.value("accessToken").toString();
             record.refreshToken = pair.value("refreshToken").toString();
             record.baseUrl = m_baseUrl;
             if (!record.isValid()) {
                 done({{ApiError::Unavailable, raw.status, 0, {}}, {}});
                 return;
             }
             send("GET", "/auth/me", QJsonValue(), record.accessToken, [this, done, record](const Raw &me) mutable {
                 if (me.status < 200 || me.status >= 300) {
                     // Nothing is kept: a login that cannot be checked is not one.
                     done({{ApiError::Unavailable, me.status, 0, {}}, {}});
                     return;
                 }
                 const UserInfo user = UserInfo::fromJson(QJsonDocument::fromJson(me.body).object());
                 record.userId = user.userId;
                 record.email = user.email;
                 record.name = user.name;
                 m_session = record;
                 done({{}, record});
             });
         });
}

void HttpApiClient::me(ApiCallback<UserInfo> done) {
    call("GET", "/auth/me", QJsonValue(), [done](const Result &result) {
        done({result.error, result.error.ok() ? UserInfo::fromJson(result.json.object()) : UserInfo()});
    });
}

void HttpApiClient::logout(ApiCallback<Unit> done) {
    const QString refresh = m_session.refreshToken;
    m_session = SessionRecord();
    if (refresh.isEmpty()) {
        done({});
        return;
    }
    send("POST", "/auth/logout", QJsonObject{{"refreshToken", refresh}}, {}, [done](const Raw &) {
        // Whatever the server answers, this device is signed out.
        done({});
    });
}

void HttpApiClient::listProjects(ApiCallback<QList<Project>> done) {
    call("GET", "/api/projects", QJsonValue(), [done](const Result &result) {
        QList<Project> projects;
        if (result.error.ok())
            for (const QJsonValue &value : result.json.array())
                projects << Project::fromJson(value.toObject());
        done({result.error, projects});
    });
}

// ---- Chat (ticket 263) ----

static void answerRequest(const ApiCallback<RequestDto> &done, const ApiError &error, const QJsonDocument &json) {
    done({error, error.ok() ? RequestDto::fromJson(json.object()) : RequestDto()});
}

void HttpApiClient::sendRequest(const SendRequest &request, ApiCallback<RequestDto> done) {
    const QString path = request.route == "model" ? "/api/requests/model" : "/api/requests";
    QJsonObject body{{"userId", request.userId}, {"text", request.text}};
    if (!request.sessionId.isEmpty())
        body.insert("sessionId", request.sessionId);
    if (!request.clientMessageId.isEmpty())
        body.insert("clientMessageId", request.clientMessageId);
    if (!request.projectId.isEmpty())
        body.insert("projectId", request.projectId);
    if (request.model.isValid())
        body.insert("model", request.model.toJson());
    if (request.allowSensitive)
        body.insert("allowSensitive", true);
    if (request.route == "steps" && !request.contextScreen.isEmpty()) {
        QJsonObject context{{"screen", request.contextScreen}};
        if (!request.contextEntityId.isEmpty())
            context.insert("entityId", request.contextEntityId);
        body.insert("context", context);
    }
    call("POST", path, body, [done](const Result &result) { answerRequest(done, result.error, result.json); });
}

void HttpApiClient::getRequest(const QString &id, ApiCallback<RequestDto> done) {
    call("GET", "/api/requests/" + QString::fromUtf8(QUrl::toPercentEncoding(id)), QJsonValue(),
         [done](const Result &result) { answerRequest(done, result.error, result.json); });
}

void HttpApiClient::cancelRequest(const QString &id, ApiCallback<RequestDto> done) {
    // No body and no Content-Type, like the web.
    call("POST", "/api/requests/" + QString::fromUtf8(QUrl::toPercentEncoding(id)) + "/cancel", QJsonValue(),
         [done](const Result &result) { answerRequest(done, result.error, result.json); });
}

void HttpApiClient::modelOptions(ApiCallback<ModelOptions> done) {
    call("GET", "/api/requests/model/options", QJsonValue(), [done](const Result &result) {
        done({result.error, result.error.ok() ? ModelOptions::fromJson(result.json.object()) : ModelOptions()});
    });
}

void HttpApiClient::freeUsage(ApiCallback<FreeUsage> done) {
    call("GET", "/api/ai/free-usage", QJsonValue(), [done](const Result &result) {
        done({result.error, result.error.ok() ? FreeUsage::fromJson(result.json.object()) : FreeUsage()});
    });
}

void HttpApiClient::listMachines(ApiCallback<MachineList> done) {
    call("GET", "/api/ai/machines", QJsonValue(), [done](const Result &result) {
        done({result.error, result.error.ok() ? MachineList::fromJson(result.json.object()) : MachineList()});
    });
}

void HttpApiClient::sendMachineTurn(const QString &machineId, const MachineTurn &turn, ApiCallback<RequestDto> done) {
    call("POST", "/api/ai/machines/" + QString::fromUtf8(QUrl::toPercentEncoding(machineId)) + "/turns", turn.toJson(),
         [done](const Result &result) { answerRequest(done, result.error, result.json); });
}

void HttpApiClient::requestTranscription(const QString &url, ApiCallback<TranscriptionRequest> done) {
    call("POST", "/api/tasks/transcription-requests", QJsonObject{{"url", url}}, [done](const Result &result) {
        const QJsonObject object = result.json.object();
        done({result.error, {object.value("created").toBool(), object.value("taskId").toString()}});
    });
}

void HttpApiClient::personAgents(ApiCallback<PersonAgents> done) {
    call("GET", "/api/ai/agents", QJsonValue(), [done](const Result &result) {
        done({result.error, result.error.ok() ? PersonAgents::fromJson(result.json.object()) : PersonAgents()});
    });
}

void HttpApiClient::setAgentModel(const QString &agentId, const ModelChoice &model, ApiCallback<Unit> done) {
    const QJsonValue value = model.isValid() ? QJsonValue(model.toJson()) : QJsonValue(QJsonValue::Null);
    call("PATCH", "/api/ai/agents/" + QString::fromUtf8(QUrl::toPercentEncoding(agentId)), QJsonObject{{"model", value}},
         [done](const Result &result) { done({result.error, {}}); });
}

void HttpApiClient::setRouterModel(const ModelChoice &model, ApiCallback<Unit> done) {
    const QJsonValue body = model.isValid() ? QJsonValue(QJsonObject{{"provider", model.provider}, {"model", model.model}})
                                            : QJsonValue();
    call(model.isValid() ? "PUT" : "DELETE", "/api/ai/router-model", body,
         [done](const Result &result) { done({result.error, {}}); });
}

void HttpApiClient::listArtifactChoices(ApiCallback<QList<ArtifactChoice>> done) {
    call("GET", "/api/artifacts?limit=20", QJsonValue(), [done](const Result &result) {
        QList<ArtifactChoice> choices;
        if (result.error.ok())
            for (const QJsonValue &value : result.json.array())
                choices << ArtifactChoice::fromJson(value.toObject());
        done({result.error, choices});
    });
}

// ---- Threads and tasks of the left bar ----

void HttpApiClient::listThreads(ApiCallback<QList<ThreadItem>> done) {
    threadPages({QString(), "awaiting_review", "reserved", "routines"}, {}, std::move(done));
}

// Asks the pages one by one: the first is every situation, the others exist only for what it left out.
void HttpApiClient::threadPages(const QStringList &situations, const QList<ThreadItem> &collected,
                                ApiCallback<QList<ThreadItem>> done) {
    const QString situation = situations.first();
    const QString path = "/api/threads?limit=100" + (situation.isEmpty() ? QString() : "&situation=" + situation);
    call("GET", path, QJsonValue(), [=](const Result &result) {
        if (!result.error.ok()) {
            done({result.error, {}});
            return;
        }
        QList<ThreadItem> threads = collected;
        QSet<QString> known;
        for (const ThreadItem &thread : collected)
            known << thread.id;
        const QJsonObject page = result.json.object();
        for (const QJsonValue &value : page.value("items").toArray()) {
            const ThreadItem thread = ThreadItem::fromJson(value.toObject());
            if (!known.contains(thread.id))
                threads << thread;
        }
        const bool everything = situation.isEmpty() && page.value("nextCursor").toString().isEmpty();
        if (everything || situations.size() == 1)
            done({{}, threads});
        else
            threadPages(situations.mid(1), threads, done);
    });
}

void HttpApiClient::setThreadSituation(const QString &id, const QString &situation, ApiCallback<Unit> done) {
    call("PUT", "/api/threads/" + QString::fromUtf8(QUrl::toPercentEncoding(id)) + "/situation",
         QJsonObject{{"situation", situation}}, [done](const Result &result) { done({result.error, {}}); });
}

void HttpApiClient::trackedTasks(ApiCallback<QList<TaskItem>> done) {
    call("GET", "/api/tasks/tracked", QJsonValue(), [done](const Result &result) {
        QList<TaskItem> tasks;
        if (result.error.ok())
            for (const QJsonValue &value : result.json.array())
                tasks << TaskItem::fromJson(value.toObject());
        done({result.error, tasks});
    });
}

// ---- Agenda and artifacts (ticket 262) ----

void HttpApiClient::agendaBlocks(const QString &from, const QString &to, ApiCallback<QList<TaskItem>> done) {
    agendaPage(from, to, {}, 0, std::make_shared<QList<TaskItem>>(), std::move(done));
}

// One page of the agenda; the next is asked from the answer of this one. The
// page count is a guard against a server that never stops.
void HttpApiClient::agendaPage(const QString &from, const QString &to, const QString &cursor, int page,
                               std::shared_ptr<QList<TaskItem>> collected, ApiCallback<QList<TaskItem>> done) {
    QString path = "/api/tasks?from=" + QString::fromLatin1(QUrl::toPercentEncoding(from))
                   + "&to=" + QString::fromLatin1(QUrl::toPercentEncoding(to)) + "&limit=100";
    if (!cursor.isEmpty())
        path += "&cursor=" + QString::fromLatin1(QUrl::toPercentEncoding(cursor));
    call("GET", path, QJsonValue(), [=](const Result &result) {
        if (!result.error.ok()) {
            done({result.error, {}});
            return;
        }
        const QJsonObject object = result.json.object();
        for (const QJsonValue &value : object.value("items").toArray())
            *collected << TaskItem::fromJson(value.toObject());
        const QString next = object.value("nextCursor").toString();
        if (next.isEmpty() || page >= 50) {
            done({{}, *collected});
            return;
        }
        agendaPage(from, to, next, page + 1, collected, done);
    });
}

void HttpApiClient::taskRequests(const QString &taskId, ApiCallback<QList<TaskRequestRef>> done) {
    call("GET", "/api/tasks/" + QString::fromLatin1(QUrl::toPercentEncoding(taskId)), QJsonValue(),
         [done](const Result &result) {
             QList<TaskRequestRef> refs;
             if (result.error.ok())
                 for (const QJsonValue &value : result.json.object().value("requests").toArray())
                     refs << TaskRequestRef::fromJson(value.toObject());
             done({result.error, refs});
         });
}

void HttpApiClient::artifacts(int limit, ApiCallback<QList<Artifact>> done) {
    call("GET", "/api/artifacts?limit=" + QString::number(limit), QJsonValue(), [done](const Result &result) {
        QList<Artifact> list;
        if (result.error.ok())
            for (const QJsonValue &value : result.json.array())
                list << Artifact::fromJson(value.toObject());
        done({result.error, list});
    });
}

// ---- Right bar (ticket 264) ----

void HttpApiClient::projectDetails(const QString &id, int taskLimit, int artifactLimit,
                                   ApiCallback<ProjectDetails> done) {
    call("GET",
         "/api/projects/" + QString::fromLatin1(QUrl::toPercentEncoding(id)) + "?taskLimit=" + QString::number(taskLimit)
             + "&artifactLimit=" + QString::number(artifactLimit),
         QJsonValue(), [done](const Result &result) {
             done({result.error, result.error.ok() ? ProjectDetails::fromJson(result.json.object()) : ProjectDetails()});
         });
}

void HttpApiClient::artifact(const QString &id, ApiCallback<Artifact> done) {
    call("GET", "/api/artifacts/" + QString::fromLatin1(QUrl::toPercentEncoding(id)), QJsonValue(),
         [done](const Result &result) {
             done({result.error, result.error.ok() ? Artifact::fromJson(result.json.object()) : Artifact()});
         });
}

// ---- Review fixes ----

void HttpApiClient::moveConversationProject(const QString &requestId, const QString &project,
                                            ApiCallback<ProjectMove> done) {
    call("PUT", "/api/requests/" + QString::fromUtf8(QUrl::toPercentEncoding(requestId)) + "/project",
         QJsonObject{{"project", project}}, [done](const Result &result) {
             done({result.error, result.error.ok() ? ProjectMove::fromJson(result.json.object()) : ProjectMove()});
         });
}

// ---- New chat (ticket 285) ----

void HttpApiClient::createProject(const QString &name, ApiCallback<Project> done) {
    call("POST", "/api/projects", QJsonObject{{"name", name}}, [done](const Result &result) {
        done({result.error, result.error.ok() ? Project::fromJson(result.json.object()) : Project()});
    });
}

// ---- Local chat (ticket 288) ----

void HttpApiClient::reportLocalChat(const QString &sessionId, const LocalChatReport &report,
                                    ApiCallback<LocalChatResult> done) {
    call("PUT", "/api/requests/local/" + QString::fromUtf8(QUrl::toPercentEncoding(sessionId)), report.toJson(),
         [done](const Result &result) {
             done({result.error, result.error.ok() ? LocalChatResult::fromJson(result.json.object()) : LocalChatResult()});
         });
}

// ---- The person's computer (ticket 526) ----

void HttpApiClient::reportMachine(const QString &machineId, const MachineReport &report,
                                  ApiCallback<MachineReportResult> done) {
    call("PUT", "/api/ai/machines/" + QString::fromUtf8(QUrl::toPercentEncoding(machineId)), report.toJson(),
         [done](const Result &result) {
             done({result.error, result.error.ok() ? MachineReportResult::fromJson(result.json.object()) : MachineReportResult()});
         });
}

// ---- Orders from the web (ADR 0093) ----

// The reply is a `text/event-stream`: each frame is `id:` and `data: <json>` lines ended by a blank line, with `:` comments in between.
// It is read whole, when the server ends it (at the first batch of orders or after the wait).
static QList<MachineOrder> ordersOfStream(const QByteArray &stream) {
    QList<MachineOrder> orders;
    for (const QByteArray &line : stream.split('\n')) {
        if (!line.startsWith("data:"))
            continue;
        const QJsonObject object = QJsonDocument::fromJson(line.mid(5).trimmed()).object();
        // The id of a turn or stop is a number; the one of a folder request (ADR 0098) is a text.
        if ((object.value("id").isDouble() || !object.value("id").toString().isEmpty()) && !object.value("kind").toString().isEmpty())
            orders << MachineOrder::fromJson(object);
    }
    return orders;
}

void HttpApiClient::pollMachineOrders(const QString &machineId, ApiCallback<QList<MachineOrder>> done) {
    call(
        "GET", "/api/ai/machines/" + QString::fromUtf8(QUrl::toPercentEncoding(machineId)) + "/orders", QJsonValue(),
        [done](const Result &result) { done({result.error, result.error.ok() ? ordersOfStream(result.body) : QList<MachineOrder>()}); },
        {}, kOrdersTimeoutMs);
}

void HttpApiClient::acceptMachineOrder(const QString &machineId, qint64 orderId, ApiCallback<MachineOrderAcceptance> done) {
    call("POST",
         "/api/ai/machines/" + QString::fromUtf8(QUrl::toPercentEncoding(machineId)) + "/orders/" + QString::number(orderId) + "/accept",
         QJsonValue(), [done](const Result &result) {
             done({result.error, result.error.ok() ? MachineOrderAcceptance::fromJson(result.json.object()) : MachineOrderAcceptance()});
         });
}

void HttpApiClient::answerMachineFolder(const QString &machineId, const QString &requestId, const MachineFolderAnswer &answer,
                                        ApiCallback<Unit> done) {
    call("POST",
         "/api/ai/machines/" + QString::fromUtf8(QUrl::toPercentEncoding(machineId)) + "/folders/"
             + QString::fromUtf8(QUrl::toPercentEncoding(requestId)) + "/answer",
         answer.toJson(), [done](const Result &result) { done({result.error, {}}); });
}

// ---- Project mark (ticket 298) ----

void HttpApiClient::markCatalog(const QString &version, ApiCallback<MarkCatalogAnswer> done) {
    // The route's ETag is the version in quotes.
    const QByteArray held = version.isEmpty() ? QByteArray() : '"' + version.toUtf8() + '"';
    call(
        "GET", "/api/projects/mark-catalog", QJsonValue(),
        [done](const Result &result) {
            if (result.error.status == 304)
                done({{}, {true, {}}});
            else
                done({result.error, {false, result.json.object()}});
        },
        held);
}

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QtTest>

#include "httpapiclient.h"
#include "testsupport.h"

using testsupport::HttpStub;

namespace {

HttpStub::Response json(int status, const QJsonObject &object) {
    return {status, QJsonDocument(object).toJson(QJsonDocument::Compact), {}};
}

QByteArray bearer(const HttpStub::Request &request) {
    return request.headers.value("authorization");
}

SessionRecord oldSession(const QString &base) {
    return {"old-access", "old-refresh", "01USER", "me@x.io", "Me", base};
}

} // namespace

// The HTTP client against a stub server whose answers are canned from
// api-notes.md: the real auth and API are never touched.
class ApiClientTests : public QObject {
    Q_OBJECT

private slots:
    void loginAsksLoginThenMe() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path == "/auth/login")
                return json(201, {{"accessToken", "access-1"}, {"refreshToken", "refresh-1"},
                                  {"accessTokenExpiresInSeconds", 900}, {"extra", true}});
            if (request.path == "/auth/me")
                return json(200, {{"userId", "01USER"}, {"email", "me@x.io"}, {"name", "Me"}, {"roles", QJsonArray()}});
            return HttpStub::Response{404, {}, {}};
        });
        HttpApiClient client(server.url());
        std::optional<ApiReply<SessionRecord>> reply;
        client.login("me@x.io", "secret", [&](const ApiReply<SessionRecord> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());

        QVERIFY(reply->ok());
        QCOMPARE(reply->value.accessToken, QString("access-1"));
        QCOMPARE(reply->value.refreshToken, QString("refresh-1"));
        QCOMPARE(reply->value.userId, QString("01USER"));
        QCOMPARE(reply->value.name, QString("Me"));
        QCOMPARE(reply->value.baseUrl, server.url());
        QCOMPARE(client.session(), reply->value);

        const auto login = server.requestsTo("/auth/login").value(0);
        QCOMPARE(login.method, QByteArray("POST"));
        QVERIFY(login.headers.value("content-type").startsWith("application/json"));
        // The body is strict on the server: exactly these two keys.
        QCOMPARE(QJsonDocument::fromJson(login.body).object(),
                 (QJsonObject{{"email", "me@x.io"}, {"password", "secret"}}));
        QCOMPARE(bearer(server.requestsTo("/auth/me").value(0)), QByteArray("Bearer access-1"));
    }

    void loginSaysWhyItFailed() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) { return HttpStub::Response{401, {}, {}}; });
        HttpApiClient client(server.url());
        std::optional<ApiReply<SessionRecord>> reply;
        client.login("a@b.c", "wrong", [&](const ApiReply<SessionRecord> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Unauthorized);
        QVERIFY(!client.session().isValid());

        reply.reset();
        server.setHandler([](const HttpStub::Request &) {
            return HttpStub::Response{429, {}, {{"Retry-After", "37"}}};
        });
        client.login("a@b.c", "wrong", [&](const ApiReply<SessionRecord> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::RateLimited);
        QCOMPARE(reply->error.retryAfterSeconds, 37);
    }

    void loginWithNobodyListeningIsANetworkError() {
        QString url;
        {
            HttpStub gone;
            url = gone.url();
        }
        HttpApiClient client(url);
        std::optional<ApiReply<SessionRecord>> reply;
        client.login("a@b.c", "x", [&](const ApiReply<SessionRecord> &r) { reply = r; });
        QTRY_VERIFY_WITH_TIMEOUT(reply.has_value(), 10000);
        QCOMPARE(reply->error.kind, ApiError::Network);
    }

    void aFailingMeAfterLoginKeepsNothing() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path == "/auth/login")
                return json(201, {{"accessToken", "a"}, {"refreshToken", "r"}});
            return HttpStub::Response{503, {}, {}};
        });
        HttpApiClient client(server.url());
        std::optional<ApiReply<SessionRecord>> reply;
        client.login("a@b.c", "x", [&](const ApiReply<SessionRecord> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Unavailable);
        QVERIFY(!client.session().isValid());
    }

    void anExpiredTokenIsRefreshedAndTheCallRetried() {
        HttpStub server;
        QStringList order;
        server.setHandler([&](const HttpStub::Request &request) {
            if (request.path == "/auth/token/refresh") {
                order << "refresh";
                return json(200, {{"accessToken", "new-access"}, {"refreshToken", "new-refresh"}});
            }
            order << "me:" + QString::fromLatin1(bearer(request));
            if (bearer(request) != "Bearer new-access")
                return HttpStub::Response{401, {}, {}};
            return json(200, {{"userId", "01USER"}, {"email", "me@x.io"}, {"name", "Me"}});
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        // The new pair is stored before the call is retried with it.
        client.setRenewalSink([&](const SessionRecord &record, std::function<void()> proceed) {
            order << "stored:" + record.refreshToken;
            proceed();
        });
        std::optional<ApiReply<UserInfo>> reply;
        client.me([&](const ApiReply<UserInfo> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(reply->value.email, QString("me@x.io"));
        QCOMPARE(order, (QStringList{"me:Bearer old-access", "refresh", "stored:new-refresh", "me:Bearer new-access"}));
        QCOMPARE(client.session().refreshToken, QString("new-refresh"));
        QCOMPARE(client.session().userId, QString("01USER"));
        // The refresh sent the old refresh token, in a strict body.
        QCOMPARE(QJsonDocument::fromJson(server.requestsTo("/auth/token/refresh").value(0).body).object(),
                 (QJsonObject{{"refreshToken", "old-refresh"}}));
    }

    void concurrentCallsShareOneRefresh() {
        HttpStub server;
        server.setHandler([&](const HttpStub::Request &request) {
            if (request.path == "/auth/token/refresh")
                return json(200, {{"accessToken", "new-access"}, {"refreshToken", "new-refresh"}});
            if (bearer(request) != "Bearer new-access")
                return HttpStub::Response{401, {}, {}};
            return HttpStub::Response{200, "[]", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        int done = 0, ok = 0;
        for (int i = 0; i < 4; ++i)
            client.listProjects([&](const ApiReply<QList<Project>> &r) { ++done; ok += r.ok(); });
        QTRY_COMPARE(done, 4);
        QCOMPARE(ok, 4);
        // A second refresh would have used a token already consumed.
        QCOMPARE(server.requestsTo("/auth/token/refresh").size(), 1);
    }

    void aRefusedRefreshSignsOut() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) { return HttpStub::Response{401, {}, {}}; });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        QSignalSpy expired(&client, &ApiClient::sessionExpired);
        std::optional<ApiReply<UserInfo>> reply;
        client.me([&](const ApiReply<UserInfo> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Unauthorized);
        QCOMPARE(expired.count(), 1);
        QVERIFY(!client.session().isValid());
    }

    void aRefreshThatCouldNotBeAskedKeepsTheSession() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path == "/auth/token/refresh")
                return HttpStub::Response{503, {}, {}};
            return HttpStub::Response{401, {}, {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        QSignalSpy expired(&client, &ApiClient::sessionExpired);
        std::optional<ApiReply<UserInfo>> reply;
        client.me([&](const ApiReply<UserInfo> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Unavailable);
        QCOMPARE(expired.count(), 0);
        QCOMPARE(client.session().refreshToken, QString("old-refresh"));
    }

    void aCallIsRetriedOnlyOnce() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path == "/auth/token/refresh")
                return json(200, {{"accessToken", "new-access"}, {"refreshToken", "new-refresh"}});
            return HttpStub::Response{401, {}, {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        std::optional<ApiReply<UserInfo>> reply;
        client.me([&](const ApiReply<UserInfo> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Unauthorized);
        QCOMPARE(server.requestsTo("/auth/token/refresh").size(), 1);
        QCOMPARE(server.requestsTo("/auth/me").size(), 2);
    }

    void logoutTellsTheServerAndForgetsEvenOnFailure() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) { return HttpStub::Response{500, {}, {}}; });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        std::optional<ApiReply<Unit>> reply;
        client.logout([&](const ApiReply<Unit> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(!client.session().isValid());
        QCOMPARE(QJsonDocument::fromJson(server.requestsTo("/auth/logout").value(0).body).object(),
                 (QJsonObject{{"refreshToken", "old-refresh"}}));
    }

    void projectsAreParsedLeniently() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path != "/api/projects")
                return HttpStub::Response{404, {}, {}};
            return HttpStub::Response{200,
                R"([{"id":"01A","name":"diario","personal":true,"x":1},{"id":"01B","name":"timeline_project","personal":false}])", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        std::optional<ApiReply<QList<Project>>> reply;
        client.listProjects([&](const ApiReply<QList<Project>> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QCOMPARE(reply->value.size(), 2);
        QVERIFY(reply->value[0].personal);
        QCOMPARE(reply->value[1].name, QString("timeline_project"));
        QCOMPARE(bearer(server.requestsTo("/api/projects").value(0)), QByteArray("Bearer old-access"));
    }

    void movingAConversationToAProjectSendsItsNameAndReadsTheMovedAnswer() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path != "/api/requests/01CHAT/project")
                return HttpStub::Response{404, {}, {}};
            return HttpStub::Response{200,
                R"({"moved":true,"project":{"id":"01B","name":"timeline_project","personal":false},"message":"Movi para timeline_project."})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        std::optional<ApiReply<ProjectMove>> reply;
        client.moveConversationProject("01CHAT", "timeline_project", [&](const ApiReply<ProjectMove> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QVERIFY(reply->value.moved);
        QCOMPARE(reply->value.project.id, QString("01B"));
        QCOMPARE(reply->value.project.name, QString("timeline_project"));
        QVERIFY(!reply->value.project.personal);
        QCOMPARE(reply->value.message, QString("Movi para timeline_project."));
        QVERIFY(reply->value.projects.isEmpty());
        const HttpStub::Request sent = server.requestsTo("/api/requests/01CHAT/project").value(0);
        QCOMPARE(sent.method, QByteArray("PUT"));
        QCOMPARE(QJsonDocument::fromJson(sent.body).object(), (QJsonObject{{"project", "timeline_project"}}));
        QCOMPARE(bearer(sent), QByteArray("Bearer old-access"));
    }

    void aProjectTheServerDoesNotKnowComesBackWithTheListAndTheMessage() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) {
            return HttpStub::Response{200,
                R"({"moved":false,"projects":[{"id":"01A","name":"diario","personal":true},{"id":"01B","name":"casa","personal":false}],"message":"Nao achei esse projeto."})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        std::optional<ApiReply<ProjectMove>> reply;
        client.moveConversationProject("01CHAT", "nada", [&](const ApiReply<ProjectMove> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(reply->ok());
        QVERIFY(!reply->value.moved);
        QVERIFY(reply->value.project.id.isEmpty());
        QCOMPARE(reply->value.projects.size(), 2);
        QCOMPARE(reply->value.projects[1].name, QString("casa"));
        QCOMPARE(reply->value.message, QString("Nao achei esse projeto."));
    }

    void aRefusedMoveIsAnError() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) { return HttpStub::Response{404, {}, {}}; });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        std::optional<ApiReply<ProjectMove>> reply;
        client.moveConversationProject("01GONE", "casa", [&](const ApiReply<ProjectMove> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::NotFound);
        QVERIFY(!reply->value.moved);
    }

    void creatingAProjectPostsItsNameAndReadsTheNewOneOrTheConflict() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path != "/api/projects" || request.method != "POST")
                return HttpStub::Response{404, {}, {}};
            if (QJsonDocument::fromJson(request.body).object().value("name").toString() == "casa")
                return HttpStub::Response{409, R"({"error":"Project already exists: casa"})", {}};
            return HttpStub::Response{201, R"({"id":"01NEW","name":"Reforma","personal":false})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        std::optional<ApiReply<Project>> made, taken;
        client.createProject("Reforma", [&](const ApiReply<Project> &r) { made = r; });
        QTRY_VERIFY(made.has_value());
        QVERIFY(made->ok());
        QCOMPARE(made->value.id, QString("01NEW"));
        QCOMPARE(made->value.name, QString("Reforma"));
        QVERIFY(!made->value.personal);
        const HttpStub::Request sent = server.requestsTo("/api/projects").value(0);
        QCOMPARE(QJsonDocument::fromJson(sent.body).object(), (QJsonObject{{"name", "Reforma"}}));
        QCOMPARE(bearer(sent), QByteArray("Bearer old-access"));
        client.createProject("casa", [&](const ApiReply<Project> &r) { taken = r; });
        QTRY_VERIFY(taken.has_value());
        QCOMPARE(taken->error.kind, ApiError::Conflict);
    }

    // ADR 0032: the body is strict, so an optional the desktop does not know is left out, never null.
    void reportingALocalChatPutsTheTurnsUnderTheSessionAndReadsTheTask() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) {
            return HttpStub::Response{200, R"({"taskId":"01TASK","created":true,"turns":[{"id":"turn-1","status":"interrupted"}]})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        LocalTurnReport turn;
        turn.id = "turn-1";
        turn.message = "oi";
        turn.status = "running";
        turn.startedAt = "2026-12-06T10:00:00.000Z";
        LocalChatReport report;
        report.program = "claude";
        report.projectId = "01PROJ";
        report.turns << turn;
        std::optional<ApiReply<LocalChatResult>> answer;
        client.reportLocalChat("5e55a10e-0288", report, [&](const ApiReply<LocalChatResult> &r) { answer = r; });
        QTRY_VERIFY(answer.has_value());
        QVERIFY(answer->ok());
        QCOMPARE(answer->value.taskId, QString("01TASK"));
        QVERIFY(answer->value.created);
        QCOMPARE(answer->value.turns.value(0).status, QString("interrupted"));
        const HttpStub::Request sent = server.requestsTo("/api/requests/local/5e55a10e-0288").value(0);
        QCOMPARE(sent.method, QByteArray("PUT"));
        QCOMPARE(bearer(sent), QByteArray("Bearer old-access"));
        QCOMPARE(QJsonDocument::fromJson(sent.body).object(),
                 (QJsonObject{{"program", "claude"},
                              {"projectId", "01PROJ"},
                              {"turns", QJsonArray{QJsonObject{{"id", "turn-1"},
                                                               {"message", "oi"},
                                                               {"status", "running"},
                                                               {"startedAt", "2026-12-06T10:00:00.000Z"}}}}}));
        // What the turn ended with goes along, the tokens and the cost under `usage`.
        report.title = "Portao";
        report.projectId.clear();
        report.turns[0].status = "completed";
        report.turns[0].answer = "pronto";
        report.turns[0].trace << LocalTraceItem{"Read", "a.txt"};
        report.turns[0].model = "claude-x";
        report.turns[0].effort = "high";
        report.turns[0].inputTokens = 10;
        report.turns[0].outputTokens = 20;
        report.turns[0].costUsd = 0.5;
        report.turns[0].finishedAt = "2026-12-06T10:00:05.000Z";
        answer.reset();
        client.reportLocalChat("5e55a10e-0288", report, [&](const ApiReply<LocalChatResult> &r) { answer = r; });
        QTRY_VERIFY(answer.has_value());
        const QJsonObject body = QJsonDocument::fromJson(server.requests().last().body).object();
        QCOMPARE(body.keys(), (QStringList{"program", "title", "turns"}));
        QCOMPARE(body.value("turns").toArray().first().toObject(),
                 (QJsonObject{{"id", "turn-1"},
                              {"message", "oi"},
                              {"status", "completed"},
                              {"answer", "pronto"},
                              {"trace", QJsonArray{QJsonObject{{"tool", "Read"}, {"summary", "a.txt"}}}},
                              {"model", "claude-x"},
                              {"effort", "high"},
                              {"usage", QJsonObject{{"inputTokens", 10}, {"outputTokens", 20}, {"costUsd", 0.5}}},
                              {"startedAt", "2026-12-06T10:00:00.000Z"},
                              {"finishedAt", "2026-12-06T10:00:05.000Z"}}));
    }

    // Ticket 526: the machine goes under its id, with the strict body of the contract (a program that is
    // not installed has a null version) and the machine the API holds comes back.
    void reportingTheMachinePutsItUnderItsIdAndReadsTheMachine() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &) {
            return HttpStub::Response{
                200, R"({"machine":{"id":"0b7e6a3c-1111-4222-8333-944455556666","online":true,"lastSeenAt":"2026-12-24T10:00:00.000Z"}})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        MachineReport report;
        report.name = "desktop";
        report.os = "linux";
        report.appVersion = "0.1.0";
        report.programs << MachineProgramReport{"claude", "ready", "2.1.337"} << MachineProgramReport{"codex", "missing", {}};
        std::optional<ApiReply<MachineReportResult>> answer;
        client.reportMachine("0b7e6a3c-1111-4222-8333-944455556666", report,
                             [&](const ApiReply<MachineReportResult> &r) { answer = r; });
        QTRY_VERIFY(answer.has_value());
        QVERIFY(answer->ok());
        QCOMPARE(answer->value.machineId, QString("0b7e6a3c-1111-4222-8333-944455556666"));
        QVERIFY(answer->value.online);
        const HttpStub::Request sent = server.requestsTo("/api/ai/machines/0b7e6a3c-1111-4222-8333-944455556666").value(0);
        QCOMPARE(sent.method, QByteArray("PUT"));
        QCOMPARE(bearer(sent), QByteArray("Bearer old-access"));
        QCOMPARE(QJsonDocument::fromJson(sent.body).object(),
                 (QJsonObject{{"name", "desktop"},
                              {"os", "linux"},
                              {"appVersion", "0.1.0"},
                              {"programs", QJsonArray{QJsonObject{{"program", "claude"}, {"state", "ready"}, {"version", "2.1.337"}},
                                                      QJsonObject{{"program", "codex"}, {"state", "missing"}, {"version", QJsonValue::Null}}}},
                              {"models", QJsonArray{}},
                              {"handledRequestId", 0}}));
    }

    // The orders come as a `text/event-stream` (comments, `id:` and `data:` lines); the app reads each frame and the empty answer of a
    // wait that ended with no order.
    void theOrdersOfTheWebAreReadFromTheEventStream() {
        HttpStub server;
        QByteArray body;
        server.setHandler([&body](const HttpStub::Request &) {
            return HttpStub::Response{200, body, {{"content-type", "text/event-stream"}}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        const QString machine = "0b7e6a3c-1111-4222-8333-944455556666";
        body = ": keep-alive\n\n"
               "id: g-1\ndata: {\"id\":\"g-1\",\"kind\":\"generate\",\"modelId\":\"bonsai-2-9b\"}\n\n"
               "id: g-2\ndata: {\"id\":\"g-2\",\"kind\":\"generate\",\"modelId\":\"qwen\"}\n\n";
        std::optional<ApiReply<QList<MachineOrder>>> answer;
        client.pollMachineOrders(machine, [&](const ApiReply<QList<MachineOrder>> &r) { answer = r; });
        QTRY_VERIFY(answer.has_value());
        QVERIFY(answer->ok());
        QCOMPARE(answer->value.size(), 2);
        QCOMPARE(answer->value.at(0).id, QString("g-1"));
        QCOMPARE(answer->value.at(0).kind, QString("generate"));
        QCOMPARE(answer->value.at(0).modelId, QString("bonsai-2-9b"));
        QVERIFY(!answer->value.at(0).isFolderRequest());
        QCOMPARE(answer->value.at(1).id, QString("g-2"));
        const HttpStub::Request sent = server.requestsTo("/api/ai/machines/" + machine.toUtf8() + "/orders").value(0);
        QCOMPARE(sent.method, QByteArray("GET"));
        QCOMPARE(bearer(sent), QByteArray("Bearer old-access"));
        body = ": keep-alive\n\n";
        answer.reset();
        client.pollMachineOrders(machine, [&](const ApiReply<QList<MachineOrder>> &r) { answer = r; });
        QTRY_VERIFY(answer.has_value());
        QVERIFY(answer->ok());
        QVERIFY(answer->value.isEmpty());
    }

    // ADR 0107: a model call is claimed with a post that answers the body for `llama-server`, and its answer goes back in ordered posts.
    void aModelCallIsClaimedAndItsAnswerIsSentInPieces() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path.endsWith("/claim"))
                return request.path.contains("/taken/")
                           ? HttpStub::Response{404, R"({"error":"x"})", {}}
                           : HttpStub::Response{200, R"({"modelId":"bonsai-2-9b","request":{"model":"bonsai-2-9b","stream":true}})", {}};
            return HttpStub::Response{200, R"({"wanted":true})", {}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        const QString machine = "0b7e6a3c-1111-4222-8333-944455556666";
        const QByteArray base = "/api/ai/machines/" + machine.toUtf8() + "/generations/g-1";

        std::optional<ApiReply<MachineGenerationJob>> job, gone;
        client.claimGeneration(machine, "g-1", [&](const ApiReply<MachineGenerationJob> &r) { job = r; });
        client.claimGeneration(machine, "taken", [&](const ApiReply<MachineGenerationJob> &r) { gone = r; });
        QTRY_VERIFY(job.has_value() && gone.has_value());
        QVERIFY(job->ok());
        QCOMPARE(job->value.modelId, QString("bonsai-2-9b"));
        QCOMPARE(job->value.request, (QJsonObject{{"model", "bonsai-2-9b"}, {"stream", true}}));
        QCOMPARE(gone->error.status, 404);
        QCOMPARE(server.requestsTo(base + "/claim").value(0).method, QByteArray("POST"));

        MachineGenerationOutput heartbeat;
        MachineGenerationOutput last;
        last.seq = 1;
        last.status = 200;
        last.text = "data: [DONE]\n\n";
        last.done = true;
        MachineGenerationOutput failed;
        failed.seq = 2;
        failed.failure = "memory";
        int answered = 0;
        for (const MachineGenerationOutput &output : {heartbeat, last, failed})
            client.sendGenerationOutput(machine, "g-1", output, [&](const ApiReply<MachineGenerationReceipt> &r) {
                QVERIFY(r.ok() && r.value.wanted);
                ++answered;
            });
        QTRY_COMPARE(answered, 3);
        QHash<int, QJsonObject> sent;
        for (const HttpStub::Request &request : server.requestsTo(base + "/output")) {
            const QJsonObject body = QJsonDocument::fromJson(request.body).object();
            sent.insert(body.value("seq").toInt(), body);
        }
        QCOMPARE(sent.value(0), (QJsonObject{{"seq", 0}, {"text", ""}}));
        QCOMPARE(sent.value(1), (QJsonObject{{"seq", 1}, {"status", 200}, {"text", "data: [DONE]\n\n"}, {"done", true}}));
        QCOMPARE(sent.value(2), (QJsonObject{{"seq", 2}, {"text", ""}, {"failure", "memory"}}));
    }

    // ADR 0102: a folder request comes in the same stream with a text id, and what answers it is the contract's own example.
    void aFolderRequestIsReadAndAnsweredWithTheContractsOwnBodies() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            return request.path.endsWith("/answer")
                       ? HttpStub::Response{204, {}, {}}
                       : HttpStub::Response{200,
                                            "id: r-1\ndata: {\"id\":\"r-1\",\"kind\":\"folders\",\"path\":\"\"}\n\n"
                                            "id: r-2\ndata: {\"id\":\"r-2\",\"kind\":\"link_folder\",\"path\":\"a/b\",\"projectId\":\"p1\",\"replace\":true}\n\n",
                                            {{"content-type", "text/event-stream"}}};
        });
        HttpApiClient client(server.url());
        client.setSession(oldSession(server.url()));
        const QString machine = "0b7e6a3c-1111-4222-8333-944455556666";
        std::optional<ApiReply<QList<MachineOrder>>> orders;
        client.pollMachineOrders(machine, [&](const ApiReply<QList<MachineOrder>> &r) { orders = r; });
        QTRY_VERIFY(orders.has_value());
        QCOMPARE(orders->value.size(), 2);
        QVERIFY(orders->value.at(0).isFolderRequest());
        QCOMPARE(orders->value.at(0).id, QString("r-1"));
        QCOMPARE(orders->value.at(1).kind, QString("link_folder"));
        QCOMPARE(orders->value.at(1).path, QString("a/b"));
        QCOMPARE(orders->value.at(1).projectId, QString("p1"));
        QVERIFY(orders->value.at(1).replace);

        QFile file(QStringLiteral(CANDEIA_CONTRACT_FIXTURES) + "/machine-folder-answers.json");
        QVERIFY(file.open(QIODevice::ReadOnly));
        const QJsonObject examples = QJsonDocument::fromJson(file.readAll()).object();
        MachineFolderAnswer folders;
        folders.result = "folders";
        folders.folders << MachineFolderAnswer::Folder{"braid", true, "01PROJCASA"}
                        << MachineFolderAnswer::Folder{QStringLiteral("fotos de família"), false, {}};
        folders.truncated = true;
        QCOMPARE(folders.toJson(), examples.value("folders").toObject());
        QCOMPARE(MachineFolderAnswer::linked().toJson(), examples.value("linked").toObject());
        QCOMPARE(MachineFolderAnswer::refused("project_has_folder").toJson(), examples.value("refused").toObject());

        std::optional<ApiReply<Unit>> sent;
        client.answerMachineFolder(machine, "r-1", folders, [&](const ApiReply<Unit> &r) { sent = r; });
        QTRY_VERIFY(sent.has_value());
        QVERIFY(sent->ok());
        const HttpStub::Request answer = server.requestsTo("/api/ai/machines/" + machine.toUtf8() + "/folders/r-1/answer").value(0);
        QCOMPARE(answer.method, QByteArray("POST"));
        QCOMPARE(QJsonDocument::fromJson(answer.body).object(), examples.value("folders").toObject());
    }

    // Ticket 532: the bodies `packages/contracts` checks against the API's own schemas are the ones this app writes and reads.
    void theMachineReportIsTheContractsOwnExample() {
        auto fixture = [](const QString &name) {
            QFile file(QStringLiteral(CANDEIA_CONTRACT_FIXTURES) + '/' + name);
            return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
        };
        MachineReport report;
        report.name = "estacao";
        report.os = "linux";
        report.appVersion = "0.5.0";
        report.programs << MachineProgramReport{"opencode", "ready", "2.6.3"} << MachineProgramReport{"claude", "missing", {}};
        report.models << MachineModelReport{"gemma-4-e2b", "Gemma 4 E2B", "Google", "google", 2600000000, "good", "ready", -1, {}}
                      << MachineModelReport{"gemma-4-e4b", "Gemma 4 E4B", "Google", "google", 5200000000, "good", "downloading", 2600000000, {}}
                      << MachineModelReport{"qwen-3-4b", "Qwen 3 4B", "Alibaba", "alibaba", 2500000000, "slow", "available", -1, "no_space"}
                      << MachineModelReport{"llama-4-scout", "Llama 4 Scout", "Meta", "meta", 60000000000, "no", "available", -1, {}};
        report.handledRequestId = 6;
        const QJsonObject body = fixture("machine-report.json");
        QVERIFY(!body.isEmpty());
        QCOMPARE(report.toJson(), body);

        const MachineReportResult answer = MachineReportResult::fromJson(fixture("machine-report-result.json"));
        QVERIFY(!answer.machineId.isEmpty());
        QCOMPARE(answer.requests.size(), 4);
        // A download of a model from Hugging Face says where it is; the app builds the link from these parts.
        QCOMPARE(answer.requests[0].id, qint64(7));
        QCOMPARE(answer.requests[0].modelId, QString("qwen-3-4b"));
        QCOMPARE(answer.requests[0].action, QString("download"));
        QVERIFY(answer.requests[0].model.has_value());
        const MachineModelSpec &hugging = *answer.requests[0].model;
        QCOMPARE(hugging.id, QString("qwen-3-4b"));
        QCOMPARE(hugging.name, QString("Qwen 3 4B"));
        QCOMPARE(hugging.company, QString("Alibaba"));
        QCOMPARE(hugging.companyId, QString("alibaba"));
        QCOMPARE(hugging.bytes, qint64(2500000000));
        QCOMPARE(hugging.sha256, QString("7f8a").repeated(16));
        QCOMPARE(hugging.kind, QString("huggingface"));
        QCOMPARE(hugging.repository, QString("Qwen/Qwen3-4B-GGUF"));
        QCOMPARE(hugging.revision, QString("0123456789abcdef0123456789abcdef01234567"));
        QCOMPARE(hugging.file, QString("Qwen3-4B-Q4_K_M.gguf"));
        // A stop carries no model.
        QCOMPARE(answer.requests[1].id, qint64(8));
        QCOMPARE(answer.requests[1].action, QString("stop"));
        QVERIFY(!answer.requests[1].model.has_value());
        // A model of the Ollama library: its name and version, no address.
        QCOMPARE(answer.requests[2].id, qint64(9));
        QCOMPARE(answer.requests[2].modelId, QString("ollama~qwen3~8b"));
        QVERIFY(answer.requests[2].model.has_value());
        const MachineModelSpec &ollama = *answer.requests[2].model;
        QCOMPARE(ollama.name, QString("qwen3 8b"));
        QCOMPARE(ollama.companyId, QString("ollama"));
        QCOMPARE(ollama.bytes, qint64(5225376192));
        QCOMPARE(ollama.kind, QString("ollama"));
        QCOMPARE(ollama.ollamaName, QString("qwen3"));
        QCOMPARE(ollama.ollamaTag, QString("8b"));
        QVERIFY(ollama.repository.isEmpty());
        // What the app reads is what it keeps: the same parts, written the same way.
        QCOMPARE(MachineModelSpec::fromJson(ollama.toJson()).toJson(), ollama.toJson());
        QCOMPARE(MachineModelSpec::fromJson(hugging.toJson()).toJson(), hugging.toJson());
        // A delete.
        QCOMPARE(answer.requests[3].id, qint64(10));
        QCOMPARE(answer.requests[3].modelId, QString("gemma-4-e2b"));
        QCOMPARE(answer.requests[3].action, QString("delete"));
        QVERIFY(!answer.requests[3].model.has_value());
    }

    // A part of a spec that is not the type of the schema is an empty one, never its text: nothing downstream guesses.
    void aSpecWithPartsOfTheWrongTypeReadsAsEmpty() {
        const QJsonObject body{{"machine", QJsonObject{{"id", "x"}, {"online", true}}},
                               {"requests", QJsonArray{QJsonObject{{"id", 1},
                                                                   {"modelId", "m"},
                                                                   {"action", "download"},
                                                                   {"model", QJsonObject{{"id", 5},
                                                                                         {"bytes", 12.5},
                                                                                         {"sha256", QJsonValue::Null},
                                                                                         {"source", "huggingface"}}}},
                                                       QJsonObject{{"id", 2}, {"modelId", "m"}, {"action", "download"}, {"model", "x"}}}}};
        const MachineReportResult answer = MachineReportResult::fromJson(body);
        QCOMPARE(answer.requests.size(), 2);
        QVERIFY(answer.requests[0].model.has_value());
        QCOMPARE(answer.requests[0].model->id, QString());
        QCOMPARE(answer.requests[0].model->bytes, qint64(-1));
        QCOMPARE(answer.requests[0].model->sha256, QString());
        QCOMPARE(answer.requests[0].model->kind, QString());
        QVERIFY(!answer.requests[1].model.has_value());
        // The request itself is still read: it is confirmed, so it does not come back for ever.
        QCOMPARE(answer.requests[1].id, qint64(2));
    }

    void theBaseUrlIsNormalised() {
        HttpApiClient client("http://127.0.0.1:3002/");
        QCOMPARE(client.baseUrl(), QString("http://127.0.0.1:3002"));
        client.setBaseUrl("  localhost:3012 ");
        QCOMPARE(client.baseUrl(), QString("https://localhost:3012"));
        client.setBaseUrl("https://auth.example.com//");
        QCOMPARE(client.baseUrl(), QString("https://auth.example.com"));
    }

    // http carries the password and the tokens in clear: it stays on this computer.
    void onlyHttpsOrHttpOnThisComputerIsAServer_data() {
        QTest::addColumn<QString>("address");
        QTest::addColumn<bool>("allowed");
        const auto row = [](const char *address, bool allowed) { QTest::newRow(address) << QString(address) << allowed; };
        row("https://auth.example.com", true);
        row("https://192.168.0.10:3002", true);
        row("auth.example.com", true);
        row("localhost:3012", true);
        row("http://localhost:3012", true);
        row("HTTP://LocalHost:3012", true);
        row("http://127.0.0.1:3002", true);
        row("http://[::1]:3002", true);
        row("http://auth.example.com", false);
        row("http://192.168.0.10:3002", false);
        row("http://0.0.0.0:3002", false);
        row("http://127.0.0.2:3002", false);
        row("http://localhost.example.com", false);
        row("http://127.0.0.1.example.com", false);
        row("http://127.0.0.1@example.com", false);
        row("http://localhost@example.com", false);
        row("http://fake.invalid", false);
        row("ftp://localhost", false);
        row("file:///etc/passwd", false);
        row("https://", false);
        row("http://", false);
        row("", false);
    }

    void onlyHttpsOrHttpOnThisComputerIsAServer() {
        QFETCH(QString, address);
        QFETCH(bool, allowed);
        QCOMPARE(serverUrlAllowed(normaliseBaseUrl(address)), allowed);
    }

    // The last door: whatever set the address, nothing is sent to a refused one. 0.0.0.0 reaches the
    // stub on this machine, so a request would be seen.
    void nothingIsSentToAServerThatIsRefused() {
        HttpStub server;
        QString address = server.url();
        address.replace("127.0.0.1", "0.0.0.0");
        HttpApiClient client(address);
        std::optional<ApiReply<SessionRecord>> reply;
        client.login("me@x.io", "secret", [&](const ApiReply<SessionRecord> &r) { reply = r; });
        QVERIFY(!reply.has_value()); // still answered later, never from inside the call
        QTRY_VERIFY(reply.has_value());
        QCOMPARE(reply->error.kind, ApiError::Network);
        QCOMPARE(server.requests().size(), 0);
    }

    // A redirect could take the password (or the bearer) to another server, in clear.
    void aRedirectToAnotherOriginIsNotFollowed() {
        HttpStub elsewhere;
        HttpStub server;
        server.setHandler([&](const HttpStub::Request &request) {
            return HttpStub::Response{307, {}, {{"Location", (elsewhere.url() + request.path).toUtf8()}}};
        });
        HttpApiClient client(server.url());
        std::optional<ApiReply<SessionRecord>> reply;
        client.login("me@x.io", "secret", [&](const ApiReply<SessionRecord> &r) { reply = r; });
        QTRY_VERIFY(reply.has_value());
        QVERIFY(!reply->ok());
        QCOMPARE(server.requests().size(), 1);
        QCOMPARE(elsewhere.requests().size(), 0);
    }
};

QTEST_MAIN(ApiClientTests)
#include "apiclient_tests.moc"

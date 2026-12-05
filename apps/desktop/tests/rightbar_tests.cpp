#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QtTest>

#include "chat.h"
#include "httpapiclient.h"
#include "inspector.h"
#include "testsupport.h"

using testsupport::HttpStub;

namespace {

// Turns as Chat hands them to later tickets (`Turn::toVariant`), built from
// the server's own JSON of api-notes.md §2.5 and §2.7.
QVariantMap turnFrom(const QByteArray &json) {
    return Turn::fromJson(QJsonDocument::fromJson(json).object()).toVariant();
}

const QByteArray kHermesTurn = R"json({
  "id": "t1", "route": "hermes", "status": "completed", "text": "pesquise",
  "steps": [],
  "entities": [{"kind": "artifact", "id": "a1", "name": "Nota", "artifactType": "text", "operation": "create"},
               {"kind": "task", "id": "k1", "name": "Tarefa", "operation": "create"}],
  "trace": {"status": "done", "fields": [{"label": "Tokens de entrada", "value": "12.345"},
                                         {"label": "Tokens lidos do cache", "value": "80.000"},
                                         {"label": "Tokens de saída", "value": "1.500"}],
    "entries": [{"id": "e1", "kind": "tool", "label": "Executou um comando", "source": "bash", "summary": "ls", "status": "done"},
                {"id": "e2", "kind": "agent", "label": "Subagente", "source": "qwen-3", "summary": "Procurar o changelog\nlinha dois", "status": "done", "durationMs": 4200},
                {"id": "e3", "kind": "agent", "label": "Subagente", "source": "qwen-3", "summary": "Ler os testes", "status": "running"}]},
  "answeredBy": {"provider": "openrouter", "model": "claude-opus-5-5", "hermes": true}
})json";

const QByteArray kStepsTurn = R"json({
  "id": "t2", "route": "steps", "status": "completed", "text": "resuma",
  "steps": [{"id": "s1", "agent": "query", "label": "Lendo as notas", "status": "completed"},
            {"id": "s2", "agent": "writer", "label": "Escrevendo", "status": "running"}],
  "entities": [{"kind": "artifact", "id": "a1", "name": "Nota", "artifactType": "text", "operation": "update"},
               {"kind": "artifact", "id": "a2", "name": "Plano", "artifactType": "text", "operation": "create"}],
  "trace": {"status": "done", "fields": [], "entries": []},
  "answeredBy": {"provider": "anthropic", "model": "claude-haiku-5-5", "hermes": false}
})json";

QVariantList turns(std::initializer_list<QByteArray> jsons) {
    QVariantList list;
    for (const QByteArray &json : jsons)
        list << turnFrom(json);
    return list;
}

QVariantMap turnWithUsage(const QString &status, const QString &input, const QString &model, const QString &cache = {}) {
    QVariantList fields;
    if (!input.isEmpty())
        fields << QVariantMap{{"label", "Tokens de entrada"}, {"value", input}};
    if (!cache.isEmpty())
        fields << QVariantMap{{"label", "Tokens lidos do cache"}, {"value", cache}};
    return QVariantMap{{"id", "x"},
                       {"status", status},
                       {"open", status == "running"},
                       {"trace", QVariantMap{{"fields", fields}, {"entries", QVariantList()}}},
                       {"answeredBy", QVariantMap{{"model", model}}}};
}

RequestDto requestFrom(const QByteArray &json) {
    return RequestDto::fromJson(QJsonDocument::fromJson(json).object());
}

// Two conversations of two projects: the first with turns, an agent entry and
// artifacts, the second a bare one.
const QByteArray kConversation = R"json({
  "id": "01CHAT", "kind": "chat", "route": "hermes", "status": "completed", "title": "Planejar",
  "project": {"id": "01PROJ", "name": "timeline_project", "personal": false}, "turnId": "t1",
  "turns": [{
    "id": "t1", "route": "hermes", "status": "completed", "text": "pesquise",
    "entities": [{"kind": "artifact", "id": "01ART", "name": "Resumo", "artifactType": "text", "operation": "create"}],
    "trace": {"status": "done", "fields": [{"label": "Tokens de entrada", "value": "50.000"}],
      "entries": [{"id": "e2", "kind": "agent", "label": "Subagente", "source": "qwen-3", "summary": "Procurar", "status": "running"}]},
    "answeredBy": {"provider": "anthropic", "model": "claude-opus-5-5", "hermes": false}
  }]
})json";

const QByteArray kOther = R"json({
  "id": "01OTHER", "kind": "chat", "route": "steps", "status": "completed", "title": "Outra",
  "project": {"id": "01PROJ2", "name": "casa", "personal": false}, "turnId": "t9",
  "turns": [{"id": "t9", "route": "steps", "status": "completed", "text": "oi", "trace": {"status": "done", "fields": [], "entries": []}}]
})json";

Artifact artifactOf(const QString &id, const QString &name, const QString &body) {
    Artifact artifact;
    artifact.id = id;
    artifact.name = name;
    artifact.type = "text";
    artifact.body = body;
    artifact.projectName = "timeline_project";
    return artifact;
}

// A signed-in Chat and Inspector on a FakeApiClient.
struct Rig {
    FakeApiClient api{"http://fake.invalid"};
    MemorySessionStore store;
    QTemporaryDir dir;
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};
    Session session{&api, &store, &settings, "http://fake.invalid"};
    Workspace workspace;
    Chat chat{&api, &session, &workspace};
    Inspector inspector{&api, &workspace, &chat};

    Rig() {
        api.setAccount({"01USER00000000000000000000", "me@x.io", "Me"}, "right");
        store.put({"stored-access", "stored-refresh", "01USER00000000000000000000", "me@x.io", "Me", session.baseUrl()});
        session.restore();
        static_cast<void>(QTest::qWaitFor([this] { return session.state() == "signedIn"; }, 5000));
        chat.setPollInterval(10);
        api.setRequests({requestFrom(kConversation), requestFrom(kOther)});
        api.setArtifacts({artifactOf("01ART", "Resumo", "# Título\n\nCorpo **forte**."), artifactOf("01ART2", "Outro", "texto")});
        ProjectDetails details;
        details.project = {"01PROJ", "timeline_project", false};
        details.description = "O app do dia a dia";
        details.tasksTotal = 12;
        TaskItem task;
        task.id = "01T";
        task.name = "Migrar o banco";
        task.kind = "chat";
        details.tasks << task;
        details.artifactsTotal = 3;
        details.artifacts << artifactOf("01ART", "Resumo", {});
        api.setProjectDetails(details);
    }

    void front(const QString &id, const QString &title) {
        workspace.openConversation(id, title);
        static_cast<void>(QTest::qWaitFor([&] { return chat.activeConversationId() == id && !chat.activeLoading(); }, 5000));
    }
};

} // namespace

// What the right bar shows about the conversation in front, computed from the
// turns Chat already holds, plus the project and artifact reads.
class RightBarTests : public QObject {
    Q_OBJECT

private slots:
    // ---- Pure computations over the turns ----

    void subagentsAreTheAgentEntriesAndTheStepsOfEveryTurn() {
        const QVariantList list = Inspector::subagentsOf(turns({kHermesTurn, kStepsTurn}));
        QCOMPARE(list.size(), 4);
        const QVariantMap first = list[0].toMap();
        QCOMPARE(first.value("name").toString(), QString("Procurar o changelog"));
        QCOMPARE(first.value("role").toString(), QString("Subagente"));
        QCOMPARE(first.value("model").toString(), QString("qwen-3"));
        QCOMPARE(first.value("durationMs").toLongLong(), qint64(4200));
        QVERIFY(!first.value("running").toBool());
        QVERIFY(list[1].toMap().value("running").toBool());
        const QVariantMap step = list[2].toMap();
        QCOMPARE(step.value("name").toString(), QString("Lendo as notas"));
        QCOMPARE(step.value("role").toString(), QString("query"));
        QVERIFY(!step.value("running").toBool());
        QVERIFY(list[3].toMap().value("running").toBool());
        QCOMPARE(Inspector::runningCount(list), 2);
    }

    void aTurnWithNoAgentsOrStepsHasNoSubagents() {
        const QVariantList list = Inspector::subagentsOf(turns({kOther}));
        QVERIFY(list.isEmpty());
        QCOMPARE(Inspector::runningCount(list), 0);
    }

    void artifactsAreListedOnceKeepingTheLatestOperation() {
        const QVariantList list = Inspector::artifactsOf(turns({kHermesTurn, kStepsTurn}));
        QCOMPARE(list.size(), 2); // the task entity is not an artifact; a1 appears twice
        QCOMPARE(list[0].toMap().value("id").toString(), QString("a1"));
        QCOMPARE(list[0].toMap().value("operation").toString(), QString("update"));
        QCOMPARE(list[0].toMap().value("type").toString(), QString("text"));
        QCOMPARE(list[1].toMap().value("name").toString(), QString("Plano"));
    }

    void contextIsInputPlusCacheReadOverTheModelWindow() {
        const QVariantMap context = Inspector::contextOf(turns({kHermesTurn}));
        QVERIFY(context.value("known").toBool());
        QCOMPARE(context.value("input").toLongLong(), qint64(12345));
        QCOMPARE(context.value("cacheRead").toLongLong(), qint64(80000));
        QCOMPARE(context.value("output").toLongLong(), qint64(1500));
        QCOMPARE(context.value("used").toLongLong(), qint64(92345));
        QCOMPARE(context.value("window").toLongLong(), qint64(200000));
        QCOMPARE(context.value("percent").toInt(), 46);
        QCOMPARE(context.value("model").toString(), QString("claude-opus-5-5"));
    }

    void thousandsSeparatorsOfAnySizeAreRead() {
        QCOMPARE(Inspector::parseCount("1.234.567"), qint64(1234567));
        QCOMPARE(Inspector::parseCount("12.345"), qint64(12345));
        QCOMPARE(Inspector::parseCount("0"), qint64(0));
        QCOMPARE(Inspector::parseCount(""), qint64(0));
    }

    void contextIsReadFromTheLastFinishedTurnWithUsage() {
        const QVariantList list{turnWithUsage("completed", "20.000", "claude-opus-5-5"),
                                turnWithUsage("completed", "100.000", "claude-opus-5-5"),
                                turnWithUsage("running", "", "claude-opus-5-5")};
        QCOMPARE(Inspector::contextOf(list).value("percent").toInt(), 50);
        // A last finished turn without usage falls back to the one before it.
        const QVariantList older{turnWithUsage("completed", "20.000", "claude-opus-5-5"),
                                 turnWithUsage("completed", "", "claude-opus-5-5")};
        QCOMPARE(Inspector::contextOf(older).value("percent").toInt(), 10);
    }

    void contextIsUnknownWithoutAnyUsage() {
        QVERIFY(!Inspector::contextOf({}).value("known").toBool());
        QCOMPARE(Inspector::contextOf({}).value("percent").toInt(), -1);
        QCOMPARE(Inspector::contextOf(turns({kStepsTurn})).value("percent").toInt(), -1);
    }

    void contextIsReadFromTheAnswerEntryWhenTheTurnFieldsAreEmpty() {
        const QVariantMap turn = turnFrom(R"j({"id":"t","status":"completed","trace":{"status":"done","fields":[],"entries":[{"id":"e","kind":"answer","status":"done","fields":[{"label":"Tokens de entrada","value":"40.000"}]}]},"answeredBy":{"model":"claude-haiku-5-5"}})j");
        QCOMPARE(Inspector::contextOf({turn}).value("percent").toInt(), 20);
    }

    void anUnknownModelUsesTheDefaultWindowAndAnOverFullContextStopsAtOneHundred() {
        QCOMPARE(Inspector::contextWindow("some-new-model"), qint64(200000));
        QCOMPARE(Inspector::contextWindow(""), qint64(200000));
        QCOMPARE(Inspector::contextOf({turnWithUsage("completed", "20.000", "some-new-model")}).value("window").toLongLong(),
                 qint64(200000));
        QCOMPARE(Inspector::contextOf({turnWithUsage("completed", "900.000", "claude-opus-5-5")}).value("percent").toInt(), 100);
    }

    // ---- Following the conversation in front ----

    void withoutAConversationEverythingIsEmpty() {
        Rig rig;
        QVERIFY(!rig.inspector.hasConversation());
        QCOMPARE(rig.inspector.projectName(), QString());
        QCOMPARE(rig.inspector.artifactsCount(), 0);
        QCOMPARE(rig.inspector.subagentsCount(), 0);
        QCOMPARE(rig.inspector.contextPercent(), -1);
    }

    void itFollowsTheFrontConversation() {
        Rig rig;
        rig.front("01CHAT", "Planejar");
        QTRY_VERIFY(rig.inspector.hasConversation());
        QCOMPARE(rig.inspector.projectName(), QString("timeline_project"));
        QCOMPARE(rig.inspector.projectId(), QString("01PROJ"));
        QCOMPARE(rig.inspector.artifactsCount(), 1);
        QCOMPARE(rig.inspector.subagentsCount(), 1);
        QCOMPARE(rig.inspector.runningSubagents(), 1);
        QCOMPARE(rig.inspector.contextPercent(), 25);
        rig.front("01OTHER", "Outra");
        QTRY_COMPARE(rig.inspector.projectName(), QString("casa"));
        QCOMPARE(rig.inspector.artifactsCount(), 0);
        QCOMPARE(rig.inspector.subagentsCount(), 0);
        QCOMPARE(rig.inspector.contextPercent(), -1);
    }

    void aPollThatChangesNothingEmitsNothing() {
        Rig rig;
        rig.front("01CHAT", "Planejar");
        QTRY_COMPARE(rig.inspector.artifactsCount(), 1);
        QSignalSpy artifacts(&rig.inspector, &Inspector::artifactsChanged);
        QSignalSpy subagents(&rig.inspector, &Inspector::subagentsChanged);
        QSignalSpy context(&rig.inspector, &Inspector::contextChanged);
        QSignalSpy project(&rig.inspector, &Inspector::projectChanged);
        emit rig.chat.activeChanged();
        emit rig.chat.activeChanged();
        QCOMPARE(artifacts.count() + subagents.count() + context.count() + project.count(), 0);
    }

    // ---- Project details ----

    void projectDetailsAreReadWhenThePanelOpensAndOnlyThen() {
        Rig rig;
        rig.front("01CHAT", "Planejar");
        QTRY_VERIFY(rig.inspector.hasConversation());
        QCOMPARE(rig.api.callCount("projectDetails"), 0);
        rig.workspace.openTool("project");
        QTRY_COMPARE(rig.inspector.projectState(), QString("ready"));
        QCOMPARE(rig.api.callCount("projectDetails"), 1);
        QCOMPARE(rig.api.calls().last().args.value("id").toString(), QString("01PROJ"));
        const QVariantMap details = rig.inspector.projectDetails();
        QCOMPARE(details.value("description").toString(), QString("O app do dia a dia"));
        QCOMPARE(details.value("tasksTotal").toInt(), 12);
        QCOMPARE(details.value("tasks").toList().first().toMap().value("name").toString(), QString("Migrar o banco"));
        QCOMPARE(details.value("artifactsTotal").toInt(), 3);
        // The polls of the conversation do not ask again.
        emit rig.chat.activeChanged();
        QTest::qWait(30);
        QCOMPARE(rig.api.callCount("projectDetails"), 1);
    }

    void projectDetailsFollowAConversationOfAnotherProjectWhileOpen() {
        Rig rig;
        rig.front("01CHAT", "Planejar");
        rig.workspace.openTool("project");
        QTRY_COMPARE(rig.inspector.projectState(), QString("ready"));
        rig.front("01OTHER", "Outra"); // casa has no details on the fake: 404
        QTRY_COMPARE(rig.inspector.projectState(), QString("failed"));
        QCOMPARE(rig.api.callCount("projectDetails"), 2);
        QVERIFY(rig.inspector.projectDetails().isEmpty());
    }

    // ---- Moving the conversation to another project ----

    static QList<Project> someProjects() {
        return {{"01DIARIO", "diario", true}, {"01PROJ", "timeline_project", false}, {"01PROJ2", "casa", false}};
    }

    void theProjectsToPickFromAreReadWhenThePanelOpens() {
        Rig rig;
        rig.api.setProjects(someProjects());
        rig.front("01CHAT", "Planejar");
        QCOMPARE(rig.api.callCount("listProjects"), 0);
        rig.workspace.openTool("project");
        QTRY_COMPARE(rig.inspector.projects().size(), 3);
        QCOMPARE(rig.inspector.projects().at(2).toMap().value("name").toString(), QString("casa"));
        QCOMPARE(rig.api.callCount("listProjects"), 1);
    }

    void pickingAnotherProjectMovesTheConversationEverywhere() {
        Rig rig;
        rig.api.setProjects(someProjects());
        rig.front("01CHAT", "Planejar");
        rig.workspace.openTool("project");
        QTRY_COMPARE(rig.inspector.projectState(), QString("ready"));
        QSignalSpy lists(&rig.workspace, &Workspace::tasksChanged);
        rig.inspector.moveToProject("01PROJ2");
        QCOMPARE(rig.inspector.moveState(), QString("moving"));
        QTRY_COMPARE(rig.inspector.projectName(), QString("casa"));
        QCOMPARE(rig.inspector.moveState(), QString("idle"));
        QCOMPARE(rig.inspector.projectId(), QString("01PROJ2"));
        QCOMPARE(rig.chat.tabs().first().toMap().value("projectName").toString(), QString("casa"));
        QCOMPARE(rig.workspace.activeProjectName(), QString("casa"));
        QCOMPARE(rig.workspace.activeConversationId(), QString("01CHAT"));
        QCOMPARE(lists.count(), 1); // the lists read again
        const auto &call = rig.api.calls();
        const auto move = std::find_if(call.begin(), call.end(), [](const auto &c) { return c.method == "moveConversationProject"; });
        QVERIFY(move != call.end());
        QCOMPARE(move->args.value("id").toString(), QString("01CHAT"));
        QCOMPARE(move->args.value("project").toString(), QString("01PROJ2"));
        // The open Project panel reads the new project.
        QTRY_COMPARE(rig.api.calls().last().args.value("id").toString(), QString("01PROJ2"));
    }

    void aProjectTheServerRefusesLeavesEverythingAndShowsItsMessage() {
        Rig rig;
        rig.api.setProjects(someProjects());
        rig.front("01CHAT", "Planejar");
        rig.workspace.openTool("project");
        QTRY_COMPARE(rig.inspector.projectState(), QString("ready"));
        QSignalSpy lists(&rig.workspace, &Workspace::tasksChanged);
        rig.inspector.moveToProject("01NOWHERE");
        QTRY_COMPARE(rig.inspector.moveState(), QString("refused"));
        QCOMPARE(rig.inspector.moveMessage(), QString("No project matches that name."));
        QCOMPARE(rig.inspector.projectName(), QString("timeline_project"));
        QCOMPARE(rig.workspace.activeProjectName(), QString("timeline_project"));
        QCOMPARE(lists.count(), 0);
        // Picking again clears the message.
        rig.inspector.moveToProject("01PROJ2");
        QTRY_COMPARE(rig.inspector.projectName(), QString("casa"));
        QCOMPARE(rig.inspector.moveMessage(), QString());
    }

    void aMoveThatFailsOnTheNetworkSaysSo() {
        Rig rig;
        rig.api.setProjects(someProjects());
        rig.front("01CHAT", "Planejar");
        rig.api.failNext("moveConversationProject", {ApiError::Network, 0, 0, "down"});
        rig.inspector.moveToProject("01PROJ2");
        QTRY_COMPARE(rig.inspector.moveState(), QString("failed"));
        QCOMPARE(rig.inspector.moveMessage(), QString()); // the panel says it in its own words
        QCOMPARE(rig.inspector.projectName(), QString("timeline_project"));
    }

    void nothingMovesWithoutAConversationOrWhenItIsAlreadyThere() {
        Rig rig;
        rig.api.setProjects(someProjects());
        rig.inspector.moveToProject("01PROJ2"); // an empty tab
        rig.front("01CHAT", "Planejar");
        rig.inspector.moveToProject("01PROJ"); // its own project
        QTest::qWait(30);
        QCOMPARE(rig.api.callCount("moveConversationProject"), 0);
    }

    // ---- The artifact being read ----

    void anArtifactRequestedOnTheBusIsFetchedAndShown() {
        Rig rig;
        QSignalSpy requested(&rig.workspace, &Workspace::artifactRequested);
        rig.workspace.openArtifact("01ART");
        QCOMPARE(rig.workspace.drawerTool(), QString("artifacts"));
        QCOMPARE(rig.inspector.selectedArtifactId(), QString("01ART"));
        QCOMPARE(rig.inspector.artifactState(), QString("loading"));
        QTRY_COMPARE(rig.inspector.artifactState(), QString("ready"));
        const QVariantMap artifact = rig.inspector.selectedArtifact();
        QCOMPARE(artifact.value("name").toString(), QString("Resumo"));
        QCOMPARE(artifact.value("body").toString(), QString("# Título\n\nCorpo **forte**."));
        QCOMPARE(artifact.value("type").toString(), QString("text"));
    }

    void anArtifactTheServerDoesNotKnowFails() {
        Rig rig;
        rig.inspector.selectArtifact("01GONE");
        QTRY_COMPARE(rig.inspector.artifactState(), QString("failed"));
        QVERIFY(rig.inspector.selectedArtifact().isEmpty());
        QCOMPARE(rig.inspector.selectedArtifactId(), QString("01GONE"));
    }

    void aLateAnswerForAnArtifactNoLongerSelectedIsDropped() {
        Rig rig;
        rig.api.holdReplies(true);
        rig.inspector.selectArtifact("01ART");
        rig.inspector.selectArtifact("01ART2");
        rig.api.holdReplies(false);
        QTRY_COMPARE(rig.inspector.artifactState(), QString("ready"));
        QCOMPARE(rig.inspector.selectedArtifact().value("id").toString(), QString("01ART2"));
    }

    void withNothingChosenTheFirstArtifactOfTheConversationIsShown() {
        Rig rig;
        rig.front("01CHAT", "Planejar");
        QTRY_COMPARE(rig.inspector.artifactsCount(), 1);
        rig.inspector.ensureArtifactSelected();
        QTRY_COMPARE(rig.inspector.artifactState(), QString("ready"));
        QCOMPARE(rig.inspector.selectedArtifactId(), QString("01ART"));
        // A choice already made is kept.
        rig.inspector.selectArtifact("01ART2");
        rig.inspector.ensureArtifactSelected();
        QCOMPARE(rig.inspector.selectedArtifactId(), QString("01ART2"));
    }

    void theFirstArtifactIsShownOnceTheConversationArrivesWhileThePanelIsOpen() {
        Rig rig;
        rig.workspace.openTool("artifacts");
        QCOMPARE(rig.inspector.selectedArtifactId(), QString());
        rig.front("01CHAT", "Planejar");
        QTRY_COMPARE(rig.inspector.selectedArtifactId(), QString("01ART"));
        QTRY_COMPARE(rig.inspector.artifactState(), QString("ready"));
    }

    // ---- The two new HTTP calls ----

    void projectDetailsAndOneArtifactAreParsedFromTheServersJson() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            if (request.path == "/api/projects/01PROJ?taskLimit=10&artifactLimit=5")
                return HttpStub::Response{200, R"j({"id":"01PROJ","name":"timeline_project","personal":false,"description":"d","createdAt":"x","tasks":{"items":[{"id":"01T","name":"Migrar","kind":"chat","actor":"agent","status":"completed","situation":"reviewed","project":{"id":"01PROJ","name":"timeline_project","personal":false}}],"total":7},"artifacts":{"items":[{"id":"01A","name":"Nota","type":"text","data":{"body":"x"}}],"total":2}})j", {}};
            if (request.path == "/api/artifacts/01A")
                return HttpStub::Response{200, R"j({"id":"01A","name":"Nota","type":"email_summary","data":{"body":"oi"},"project":{"id":"p","name":"diario","personal":true},"tasks":[]})j", {}};
            return HttpStub::Response{404, R"j({"error":"nao"})j", {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "01USER", "me@x.io", "Me", server.url()});

        std::optional<ApiReply<ProjectDetails>> details;
        client.projectDetails("01PROJ", 10, 5, [&](const ApiReply<ProjectDetails> &r) { details = r; });
        QTRY_VERIFY(details.has_value());
        QVERIFY(details->ok());
        QCOMPARE(details->value.project.name, QString("timeline_project"));
        QCOMPARE(details->value.description, QString("d"));
        QCOMPARE(details->value.tasksTotal, 7);
        QCOMPARE(details->value.tasks.first().name, QString("Migrar"));
        QCOMPARE(details->value.artifactsTotal, 2);
        QCOMPARE(details->value.artifacts.first().id, QString("01A"));

        std::optional<ApiReply<Artifact>> artifact;
        client.artifact("01A", [&](const ApiReply<Artifact> &r) { artifact = r; });
        QTRY_VERIFY(artifact.has_value());
        QVERIFY(artifact->ok());
        QCOMPARE(artifact->value.type, QString("email_summary"));
        QCOMPARE(artifact->value.body, QString("oi"));
        QVERIFY(artifact->value.personal);

        std::optional<ApiReply<Artifact>> missing;
        client.artifact("01NOPE", [&](const ApiReply<Artifact> &r) { missing = r; });
        QTRY_VERIFY(missing.has_value());
        QCOMPARE(missing->error.kind, ApiError::NotFound);
    }
};

QTEST_MAIN(RightBarTests)
#include "rightbar_tests.moc"

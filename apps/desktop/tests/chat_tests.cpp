#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSignalSpy>
#include <QtTest>

#include "chat.h"
#include "chatrefs.h"
#include "httpapiclient.h"
#include "testsupport.h"

using testsupport::HttpStub;

namespace {

// api-notes.md §2.5: a GET /api/requests/{id}, as the server writes it.
const char *const kRequestJson = R"json({
  "id": "01CHAT", "kind": "chat", "route": "model", "status": "completed", "title": "Planejar migracao",
  "project": {"id": "01PROJ", "name": "diario", "personal": true},
  "situation": "reviewed", "text": "ls", "message": "pronto", "turnId": "turn-1",
  "model": {"provider": "anthropic", "model": "claude-opus-5-5", "effort": "high"},
  "turns": [{
    "id": "turn-1", "route": "model", "status": "completed", "text": "liste os arquivos",
    "steps": [{"id": "s1", "agent": "query", "label": "Consultando a agenda", "status": "completed"}],
    "entities": [{"kind": "task", "id": "t1", "name": "Tarefa", "operation": "create", "linkedTo": []},
                 {"kind": "artifact", "id": "a1", "name": "Nota", "artifactType": "text", "operation": "update", "linkedTo": []}],
    "message": "pronto", "progress": "Executando comando",
    "trace": {"route": "model", "status": "done", "durationMs": 8123,
      "fields": [{"label": "Modelo", "value": "claude-opus-5-5"}, {"label": "Tokens de entrada", "value": "12.345"}],
      "entries": [{"id": "e1", "kind": "tool", "label": "Executou um comando", "source": "bash", "summary": "ls -la",
                   "status": "done", "durationMs": 120, "fields": [{"label": "Codigo", "value": "0"}],
                   "sections": [{"title": "Resultado", "text": "total 0", "code": true}]}]},
    "answeredBy": {"provider": "anthropic", "model": "claude-opus-5-5"}
  }]
})json";

const char *const kOptionsJson = R"json({
  "companies": [
    {"id": "anthropic", "name": "Anthropic", "models": [
      {"id": "anthropic/claude-haiku-5-5", "name": "Haiku 5.5", "connections": [
        {"provider": "anthropic", "name": "Anthropic", "model": "claude-haiku-5-5", "efforts": ["low", "medium", "high", "max"], "fast": false, "ultracode": false}]},
      {"id": "anthropic/claude-opus-5-5", "name": "Opus 5.5", "connections": [
        {"provider": "anthropic", "name": "Anthropic", "model": "claude-opus-5-5", "efforts": ["low", "medium", "high", "max"], "fast": false, "ultracode": false}]}]},
    {"id": "openai", "name": "OpenAI", "models": [
      {"id": "openai/gpt-x", "name": "GPT X", "connections": [
        {"provider": "openai", "name": "OpenAI", "model": "gpt-x", "efforts": ["low", "medium", "high", "max"], "fast": false, "ultracode": false}]}]}],
  "default": {"provider": "anthropic", "model": "claude-haiku-5-5", "effort": "medium"}
})json";

// One model with a level this app does not know, one that two connections reach (the second lists its
// levels out of order) and one with no levels to choose.
const char *const kCompaniesJson = R"json({
  "companies": [{"id": "openai", "name": "OpenAI", "models": [
    {"id": "openai/gpt-x", "name": "GPT X", "connections": [
      {"provider": "openai", "name": "OpenAI", "model": "gpt-x", "efforts": ["none", "low", "xhigh", "ultra"], "fast": false, "ultracode": false}]},
    {"id": "openai/gpt-y", "name": "GPT Y", "connections": [
      {"provider": "openai", "name": "OpenAI", "model": "gpt-y", "efforts": ["low", "medium"], "fast": false, "ultracode": false},
      {"provider": "openrouter", "name": "OpenRouter", "model": "openai/gpt-y", "efforts": ["low", "minimal"], "fast": false, "ultracode": false}]},
    {"id": "openai/gpt-z", "name": "GPT Z", "connections": [
      {"provider": "openai", "name": "OpenAI", "model": "gpt-z", "efforts": [], "fast": false, "ultracode": false}]}]}],
  "default": {"provider": "openai", "model": "gpt-x", "effort": "medium"}
})json";

RequestDto requestFrom(const char *json) {
    return RequestDto::fromJson(QJsonDocument::fromJson(json).object());
}

RequestDto runningRequest(const QString &id, const QString &route = "steps") {
    RequestDto request;
    request.id = id;
    request.kind = "chat";
    request.route = route;
    request.status = "running";
    request.title = "Conversa " + id;
    request.project = {"01PROJ", "diario", true};
    Turn turn;
    turn.id = "turn-" + id;
    turn.route = route;
    turn.status = "running";
    turn.text = "pergunta";
    request.turns << turn;
    return request;
}

// A signed-in Chat on a FakeApiClient, polling fast.
struct Rig {
    FakeApiClient api{"https://fake.invalid"};
    MemorySessionStore store;
    QTemporaryDir dir;
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};
    Session session{&api, &store, &settings, "https://fake.invalid"};
    Workspace workspace;
    Chat chat{&api, &session, &workspace};

    explicit Rig(bool withModels = true, const char *options = kOptionsJson) {
        if (withModels)
            api.setModelOptions(ModelOptions::fromJson(QJsonDocument::fromJson(options).object()));
        api.setAccount({"01USER00000000000000000000", "me@x.io", "Me"}, "right");
        store.put({"stored-access", "stored-refresh", "01USER00000000000000000000", "me@x.io", "Me", session.baseUrl()});
        session.restore();
        static_cast<void>(QTest::qWaitFor([this] { return session.state() == "signedIn"; }, 5000));
        chat.setPollInterval(10);
        // The model options arrive once signed in.
        if (withModels)
            static_cast<void>(QTest::qWaitFor([this] { return !chat.efforts().isEmpty(); }, 5000));
    }

    void type(const QString &text) { chat.setDraft(text); }
    QVariantMap lastCall(const QString &method) const {
        for (int i = int(api.calls().size()) - 1; i >= 0; --i)
            if (api.calls()[i].method == method)
                return api.calls()[i].args;
        return {};
    }
};

} // namespace

// Tabs, turns, the composer and the polling, against the fake server.
class ChatTests : public QObject {
    Q_OBJECT

private slots:
    // ---- Parsing ----

    void aRequestIsParsedWithItsTurnsTraceAndEntities() {
        const RequestDto request = requestFrom(kRequestJson);
        QCOMPARE(request.id, QString("01CHAT"));
        QCOMPARE(request.route, QString("model"));
        QCOMPARE(request.title, QString("Planejar migracao"));
        QVERIFY(request.project.personal);
        QCOMPARE(request.model.effort, QString("high"));
        QVERIFY(!request.isOpen());
        QCOMPARE(request.turns.size(), 1);
        const Turn &turn = request.turns.first();
        QCOMPARE(turn.id, QString("turn-1"));
        QCOMPARE(turn.text, QString("liste os arquivos"));
        QCOMPARE(turn.steps.first().label, QString("Consultando a agenda"));
        QCOMPARE(turn.entities.size(), 2);
        QCOMPARE(turn.entities.last().artifactType, QString("text"));
        QCOMPARE(turn.traceDurationMs, qint64(8123));
        QCOMPARE(turn.traceFields.last().value, QString("12.345"));
        QCOMPARE(turn.traceEntries.size(), 1);
        QCOMPARE(turn.traceEntries.first().source, QString("bash"));
        QCOMPARE(turn.traceEntries.first().durationMs, qint64(120));
        QVERIFY(turn.traceEntries.first().sections.first().code);
        QCOMPARE(turn.answeredBy.model, QString("claude-opus-5-5"));

        const QVariantMap shown = turn.toVariant();
        QCOMPARE(shown.value("traceCount").toInt(), 1);
        QCOMPARE(shown.value("author").toString(), QString("claude-opus-5-5"));
    }

    void theAssistenteSendAnswerCarriesJustTheId() {
        const RequestDto request = RequestDto::fromJson({{"requestId", "01NEW"}});
        QCOMPARE(request.id, QString("01NEW"));
        QVERIFY(request.turns.isEmpty());
    }

    void aTurnOfTheRemovedHermesIsAuthoredByItsModel() {
        const Turn turn = Turn::fromJson(QJsonDocument::fromJson(
            R"j({"id":"x","route":"hermes","status":"completed","answeredBy":{"provider":"openrouter","model":"qwen","hermes":true}})j").object());
        QCOMPARE(turn.toVariant().value("author").toString(), QString("qwen"));
        QVERIFY(!turn.answeredBy.toVariant().contains("hermes"));
    }

    // ---- References ----

    void referencesAreDerivedFromTheTurn_data() {
        QTest::addColumn<QString>("json");
        QTest::addColumn<QStringList>("expected"); // "artifact:<id>" or the tool name
        QTest::newRow("artifact entity")
            << R"j({"entities":[{"kind":"artifact","id":"a1","name":"Nota"},{"kind":"artifact","id":"a1","name":"Nota"},{"kind":"task","id":"t1"}]})j"
            << QStringList{"artifact:a1"};
        QTest::newRow("shell command")
            << R"j({"trace":{"entries":[{"kind":"tool","label":"Executou um comando","source":"bash","summary":"ls"}]}})j"
            << QStringList{"terminal"};
        QTest::newRow("file tool")
            << R"j({"trace":{"entries":[{"kind":"tool","label":"Leu um arquivo","source":"read","summary":"a.md"}]}})j"
            << QStringList{"files"};
        QTest::newRow("a git command in the trace")
            << R"j({"trace":{"entries":[{"kind":"tool","label":"Executou um comando","source":"bash","summary":"git worktree add ../x -b feat/x"}]}})j"
            << QStringList{"terminal", "worktree"};
        QTest::newRow("a deploy command in the trace")
            << R"j({"trace":{"entries":[{"kind":"tool","label":"Executou um comando","source":"bash","summary":"pnpm dev"}]}})j"
            << QStringList{"terminal", "worktree"};
        QTest::newRow("the dev log read as a file")
            << R"j({"trace":{"entries":[{"kind":"tool","label":"Leu um arquivo","source":"read","summary":".agents/runtime/dev.log"}]}})j"
            << QStringList{"files", "worktree"};
        QTest::newRow("worktree words in the answer do not count")
            << R"j({"message":"A branch esta pronta e o deploy terminou."})j" << QStringList{};
        QTest::newRow("worktree words in a thought do not count")
            << R"j({"trace":{"entries":[{"kind":"thought","label":"Pensando","summary":"vou criar a branch e fazer o deploy"}]}})j"
            << QStringList{};
        QTest::newRow("a user message about a branch has no worktree button")
            << R"j({"text":"crie uma branch para o deploy do preview","message":"Feito."})j" << QStringList{};
        QTest::newRow("local url in tool output")
            << R"j({"trace":{"entries":[{"kind":"tool","label":"Executou um comando","source":"bash","summary":"curl -I","sections":[{"title":"Resultado","text":"Abra https://demo.braid.local:8443 para ver.","code":true}]}]}})j"
            << QStringList{"terminal", "browser"};
        QTest::newRow("localhost url in a tool summary")
            << R"j({"trace":{"entries":[{"kind":"tool","label":"Executou um comando","source":"bash","summary":"curl http://localhost:3000/x"}]}})j"
            << QStringList{"terminal", "browser"};
        QTest::newRow("a url only in the answer does not count")
            << R"j({"message":"Veja http://localhost:3000/x"})j" << QStringList{};
        QTest::newRow("artifact mention without entity")
            << R"j({"message":"Guardei nos artefatos."})j" << QStringList{"artifacts"};
        QTest::newRow("a plain answer has none") << R"j({"message":"Ola, tudo bem?"})j" << QStringList{};
        QTest::newRow("everything, in order")
            << R"j({"entities":[{"kind":"artifact","id":"a2","name":"N"}],"trace":{"entries":[{"kind":"tool","label":"x","source":"bash","summary":"git switch -c x && curl http://localhost:3000"},{"kind":"tool","label":"y","source":"edit"}]}})j"
            << QStringList{"artifact:a2", "terminal", "files", "worktree", "browser"};
    }

    void referencesAreDerivedFromTheTurn() {
        QFETCH(QString, json);
        QFETCH(QStringList, expected);
        QStringList found;
        for (const ChatRef &ref : ChatRefs::of(Turn::fromJson(QJsonDocument::fromJson(json.toUtf8()).object())))
            found << (ref.kind == ChatRef::Artifact ? "artifact:" + ref.id : ref.tool);
        QCOMPARE(found, expected);
    }

    // ---- Tabs ----

    void startsWithOneEmptyTab() {
        Rig r;
        QCOMPARE(r.chat.tabs().size(), 1);
        QCOMPARE(r.chat.activeConversationId(), QString());
        QCOMPARE(r.workspace.activeConversationId(), QString());
        QVERIFY(!r.chat.canSend());
    }

    void plusAlwaysOpensANewEmptyTabEvenWhileATurnRuns() {
        Rig r;
        r.api.setRequests({runningRequest("01RUN")});
        r.workspace.openConversation("01RUN", "Rodando");
        QTRY_VERIFY(r.chat.activeRunning());
        r.workspace.requestNewTab();
        r.workspace.requestNewTab();
        QCOMPARE(r.chat.tabs().size(), 3);
        QCOMPARE(r.chat.activeConversationId(), QString());
        QVERIFY(!r.chat.activeRunning());
        // The running one is still there, still running.
        QVERIFY(r.chat.tabs().first().toMap().value("running").toBool());
    }

    void aRequestedConversationOpensOrFocusesItsTab() {
        Rig r;
        r.api.setRequests({requestFrom(kRequestJson), runningRequest("01RUN")});
        r.workspace.openConversation("01CHAT", "Planejar migracao");
        QTRY_COMPARE(r.chat.activeTurns().size(), 1);
        r.workspace.requestNewTab();
        r.workspace.openConversation("01RUN", "Rodando");
        QCOMPARE(r.chat.tabs().size(), 2);
        QCOMPARE(r.chat.activeConversationId(), QString("01RUN"));
        r.workspace.openConversation("01CHAT", "Planejar migracao");
        QCOMPARE(r.chat.tabs().size(), 2); // focused, not duplicated
        QCOMPARE(r.chat.activeConversationId(), QString("01CHAT"));
    }

    void anEmptyFrontTabTakesTheConversationInsteadOfPilingUp() {
        Rig r;
        r.api.setRequests({requestFrom(kRequestJson)});
        r.workspace.openConversation("01CHAT", "Planejar migracao");
        QCOMPARE(r.chat.tabs().size(), 1);
        QCOMPARE(r.chat.activeConversationId(), QString("01CHAT"));
    }

    void theWorkspaceFollowsTheFrontTab() {
        Rig r;
        r.api.setRequests({requestFrom(kRequestJson)});
        r.workspace.openConversation("01CHAT", "Planejar migracao");
        QTRY_COMPARE(r.workspace.activeProjectName(), QString("diario"));
        QCOMPARE(r.workspace.activeConversationId(), QString("01CHAT"));
        QVERIFY(r.workspace.activeProjectPersonal());
        r.workspace.requestNewTab();
        QCOMPARE(r.workspace.activeConversationId(), QString());
        QCOMPARE(r.workspace.activeProjectName(), QString());
    }

    void closingTheFrontTabBringsItsNeighbourUpAndTheLastOneReopensEmpty() {
        Rig r;
        r.api.setRequests({requestFrom(kRequestJson), runningRequest("01RUN")});
        r.workspace.openConversation("01CHAT", "A");
        r.workspace.requestNewTab();
        r.workspace.openConversation("01RUN", "B");
        QCOMPARE(r.chat.tabs().size(), 2);
        QCOMPARE(r.chat.activeConversationId(), QString("01RUN"));
        r.workspace.requestCloseTab();
        QCOMPARE(r.chat.tabs().size(), 1);
        QCOMPARE(r.chat.activeConversationId(), QString("01CHAT"));
        r.workspace.requestCloseTab(); // the last tab closes into a fresh empty one
        QCOMPARE(r.chat.tabs().size(), 1);
        QCOMPARE(r.chat.activeConversationId(), QString());
    }

    void eachTabKeepsItsOwnDraftAndChips() {
        Rig r;
        r.type("primeiro");
        r.chat.addChip("a1", "Nota");
        r.workspace.requestNewTab();
        QCOMPARE(r.chat.draft(), QString());
        QVERIFY(r.chat.chips().isEmpty());
        r.type("segundo");
        r.chat.activate(r.chat.tabs().first().toMap().value("key").toString());
        QCOMPARE(r.chat.draft(), QString("primeiro"));
        QCOMPARE(r.chat.chips().size(), 1);
    }

    // ---- Sending ----

    void theAssistenteRouteSendsToRequestsWithTheUserAndAMessageId() {
        Rig r;
        r.type("  oi, tudo bem?  ");
        QVERIFY(r.chat.canSend());
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap sent = r.lastCall("sendRequest");
        QCOMPARE(sent.value("route").toString(), QString("steps"));
        QCOMPARE(sent.value("userId").toString(), QString("01USER00000000000000000000"));
        QCOMPARE(sent.value("text").toString(), QString("oi, tudo bem?"));
        QCOMPARE(sent.value("sessionId").toString(), QString());
        QVERIFY(QRegularExpression("^[A-Za-z0-9_-]{1,128}$").match(sent.value("clientMessageId").toString()).hasMatch());
        // The model of the composer goes along with its effort: not the server's default here, which is
        // its Claude (never offered in a new chat of the desktop).
        QCOMPARE(sent.value("model").toMap().value("model").toString(), QString("gpt-x"));
        QCOMPARE(sent.value("model").toMap().value("effort").toString(), QString("medium"));
    }

    void theNextMessageOfAConversationCarriesItsSessionId() {
        Rig r;
        r.type("um");
        r.chat.send();
        QTRY_VERIFY(!r.chat.activeConversationId().isEmpty());
        const QString id = r.chat.activeConversationId();
        r.type("dois");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 2);
        QCOMPARE(r.lastCall("sendRequest").value("sessionId").toString(), id);
        QTRY_COMPARE(r.chat.activeTurns().size(), 2);
    }

    void theModelRouteCarriesTheChoice() {
        Rig r;
        r.chat.chooseRoute("model");
        r.chat.chooseModel("openai", "gpt-x"); // the server's Claude is not offered on the desktop
        r.chat.cycleEffort(); // medium -> high
        r.type("faca");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap sent = r.lastCall("sendRequest");
        QCOMPARE(sent.value("route").toString(), QString("model"));
        QCOMPARE(sent.value("model").toMap().value("model").toString(), QString("gpt-x"));
        QCOMPARE(sent.value("model").toMap().value("effort").toString(), QString("high"));
    }

    void theEffortIsOneTheChosenModelTakes() {
        Rig r(true, kCompaniesJson);
        r.chat.chooseRoute("model");
        QCOMPARE(r.chat.efforts(), QStringList({"none", "low", "xhigh", "ultra"}));
        QCOMPARE(r.chat.effort(), QString("low")); // "medium" asked: the highest the model takes below it
        r.chat.cycleEffort();
        QCOMPARE(r.chat.effort(), QString("xhigh"));
        r.chat.chooseModel("openai", "gpt-y");
        QCOMPARE(r.chat.effort(), QString("medium"));
        r.type("faca");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.lastCall("sendRequest").value("model").toMap().value("effort").toString(), QString("medium"));
        r.chat.chooseModel("openai", "gpt-x"); // what was asked stays
        QCOMPARE(r.chat.effort(), QString("xhigh"));
    }

    void aModelIsListedOnceWithTheConnectionsThatReachIt() {
        Rig r(true, kCompaniesJson);
        r.chat.chooseRoute("model");
        QCOMPARE(r.chat.modelChoices().size(), 3);
        const QVariantMap row = r.chat.modelChoices().at(1).toMap();
        QCOMPARE(row.value("name").toString(), QString("GPT Y"));
        QCOMPARE(row.value("companyName").toString(), QString("OpenAI"));
        QCOMPARE(row.value("connections").toList().size(), 2);
        // Each connection has its own levels: the second takes no "medium", so the highest below it goes.
        r.chat.chooseModel("openrouter", "openai/gpt-y");
        QCOMPARE(r.chat.modelChoice().value("providerName").toString(), QString("OpenRouter"));
        QCOMPARE(r.chat.modelChoice().value("name").toString(), QString("GPT Y"));
        QCOMPARE(r.chat.efforts(), QStringList({"low", "minimal"}));
        QCOMPARE(r.chat.effort(), QString("low"));
        r.type("faca");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap sent = r.lastCall("sendRequest").value("model").toMap();
        QCOMPARE(sent.value("provider").toString(), QString("openrouter"));
        QCOMPARE(sent.value("model").toString(), QString("openai/gpt-y"));
        QCOMPARE(sent.value("effort").toString(), QString("low"));
    }

    void aModelWithoutLevelsShowsNoneAndCarriesTheAskedOne() {
        Rig r(true, kCompaniesJson);
        r.chat.chooseRoute("model");
        r.chat.chooseModel("openai", "gpt-z");
        QVERIFY(r.chat.efforts().isEmpty());
        r.type("faca");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.lastCall("sendRequest").value("model").toMap().value("effort").toString(), QString("medium"));
    }

    void aTurnNamesTheAgentThatAnswered() {
        const Turn named = Turn::fromJson(QJsonDocument::fromJson(
            R"j({"id":"a","status":"completed","message":"ok","agent":{"id":"01AGENT","name":"Programador","icon":"code"}})j").object());
        QCOMPARE(named.toVariant().value("agentName").toString(), QString("Programador"));
        const Turn plain = Turn::fromJson(QJsonDocument::fromJson(R"j({"id":"b","status":"completed","message":"ok"})j").object());
        QVERIFY(plain.toVariant().contains("agentName"));
        QCOMPARE(plain.toVariant().value("agentName").toString(), QString());
    }

    // The router in doubt (#514): the run waits on a question, and what is typed answers it.
    void theRoutersQuestionShowsAndAWrittenAnswerGoesToTheSameConversation() {
        Rig r;
        r.api.setRequests({requestFrom(R"j({"id":"01ASK","kind":"chat","route":"steps","status":"waiting","title":"Viagem",
          "project":{"id":"01PROJ","name":"diario","personal":true},
          "turns":[{"id":"t1","route":"steps","status":"waiting","text":"Veja a viagem","message":"O que quer fazer com a viagem?",
            "options":[{"id":"o1","text":"Montar o roteiro"},{"id":"o2","text":"Ver os gastos"}]}]})j")});
        r.workspace.openConversation("01ASK", "Viagem");
        QTRY_COMPARE(r.chat.activeTurns().size(), 1);
        QCOMPARE(r.chat.activeTurns().first().toMap().value("message").toString(), QString("O que quer fazer com a viagem?"));
        r.type("so o roteiro");
        QVERIFY(r.chat.canSend());
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.lastCall("sendRequest").value("sessionId").toString(), QString("01ASK"));
        QCOMPARE(r.lastCall("sendRequest").value("text").toString(), QString("so o roteiro"));
    }

    void chipsAreEncodedAsLeadingLinesAndTheStepsRouteAlsoSendsContext() {
        Rig r;
        r.chat.addChip("01ART1", "Notas");
        r.chat.addChip("01ART1", "Notas"); // no duplicates
        r.chat.addChip("01ART2", "Resumo");
        QCOMPARE(r.chat.chips().size(), 2);
        r.type("resuma");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap sent = r.lastCall("sendRequest");
        QCOMPARE(sent.value("text").toString(), QString("@Notas (artefato:01ART1)\n@Resumo (artefato:01ART2)\nresuma"));
        QCOMPARE(sent.value("context").toMap().value("screen").toString(), QString("artifact"));
        QCOMPARE(sent.value("context").toMap().value("entityId").toString(), QString("01ART1"));
        QVERIFY(r.chat.chips().isEmpty()); // the chips went with the message
        QVERIFY(r.chat.draft().isEmpty());

        // The model route has no context field.
        r.workspace.requestNewTab();
        r.chat.chooseRoute("model");
        r.chat.addChip("01ART1", "Notas");
        r.type("de novo");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 2);
        QVERIFY(!r.lastCall("sendRequest").contains("context"));
        QVERIFY(r.lastCall("sendRequest").value("text").toString().startsWith("@Notas (artefato:01ART1)"));
    }

    void attachRequestsFromTheWorkspaceAddAChip() {
        Rig r;
        r.workspace.attachArtifact("01ART9", "Plano");
        QCOMPARE(r.chat.chips().first().toMap().value("name").toString(), QString("Plano"));
        r.chat.removeChip("01ART9");
        QVERIFY(r.chat.chips().isEmpty());
    }

    void aMessageOverTheLimitIsRefusedAndNothingIsSent() {
        Rig r;
        r.type(QString(12001, 'x'));
        r.chat.send();
        QCOMPARE(r.chat.sendError(), QString("tooLong"));
        QCOMPARE(r.api.callCount("sendRequest"), 0);
        r.type(QString(12000, 'x'));
        QCOMPARE(r.chat.sendError(), QString());
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
    }

    void anEmptyMessageCannotBeSent() {
        Rig r;
        r.type("   \n  ");
        QVERIFY(!r.chat.canSend());
        r.chat.send();
        QCOMPARE(r.api.callCount("sendRequest"), 0);
    }

    void theThreadListIsToldWhenASendReturnsAndTheMessageShowsAtOnce() {
        Rig r;
        QSignalSpy changed(&r.workspace, &Workspace::tasksChanged);
        r.api.holdReplies(true);
        r.type("oi");
        r.chat.send();
        QVERIFY(r.chat.sending());
        QVERIFY(!r.chat.canSend());
        QCOMPARE(changed.count(), 0);
        r.api.holdReplies(false);
        QTRY_COMPARE(changed.count(), 1);
        QVERIFY(!r.chat.sending());
        // The user's message is already in the stream, and the conversation is running.
        QTRY_VERIFY(r.chat.activeRunning());
        QCOMPARE(r.chat.activeTurns().first().toMap().value("userText").toString(), QString("oi"));
        QCOMPARE(r.chat.tabs().first().toMap().value("title").toString(), QString("oi"));
    }

    void aFailedSendKeepsTheMessageAndRetryingReusesItsId() {
        Rig r;
        r.api.failNext("sendRequest", {ApiError::Unavailable, 503, 0, {}});
        r.type("tente");
        r.chat.send();
        QTRY_COMPARE(r.chat.sendError(), QString("unavailable"));
        QCOMPARE(r.chat.draft(), QString("tente")); // back in the box
        QVERIFY(r.chat.activeConversationId().isEmpty());
        const QString first = r.lastCall("sendRequest").value("clientMessageId").toString();
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 2);
        QCOMPARE(r.lastCall("sendRequest").value("clientMessageId").toString(), first);
        QTRY_VERIFY(!r.chat.activeConversationId().isEmpty());
        // A different message is a different id.
        r.type("outra");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 3);
        QVERIFY(r.lastCall("sendRequest").value("clientMessageId").toString() != first);
    }

    // ---- Following a turn ----

    void aRunningConversationIsPolledUntilItEndsThenTheListsAreToldAgain() {
        Rig r;
        QSignalSpy changed(&r.workspace, &Workspace::tasksChanged);
        r.type("trabalhe");
        r.chat.send();
        QTRY_COMPARE(changed.count(), 1);
        const QString id = r.chat.activeConversationId();
        QTRY_VERIFY(r.api.callCount("getRequest") >= 2); // it keeps asking
        QVERIFY(r.chat.activeRunning());

        r.api.finishRequest(id, "feito **agora**", {}, {{"artifact", "01A", "Resumo", "text", "create"}});
        QTRY_VERIFY(!r.chat.activeRunning());
        QTRY_COMPARE(changed.count(), 2);
        const QVariantMap turn = r.chat.activeTurns().last().toMap();
        QCOMPARE(turn.value("message").toString(), QString("feito **agora**"));
        QCOMPARE(turn.value("refs").toList().first().toMap().value("id").toString(), QString("01A"));
        // Done: it stops asking.
        const int calls = r.api.callCount("getRequest");
        QTest::qWait(60);
        QCOMPARE(r.api.callCount("getRequest"), calls);
    }

    void aRunningTurnSlowsDownWhileTheWindowIsInactiveAndCatchesUpOnReturn() {
        Rig r;
        r.chat.setInactivePollInterval(5000);
        r.api.setRequests({runningRequest("01RUN")});
        r.workspace.openConversation("01RUN", "Rodando");
        QTRY_VERIFY(r.chat.activeRunning());
        QCOMPARE(r.chat.pollInterval(), 10);
        r.workspace.setWindowActive(false);
        QCOMPARE(r.chat.pollInterval(), 5000); // slower, not stopped
        QTest::qWait(30); // an answer in flight lands
        const int slowed = r.api.callCount("getRequest");
        QTest::qWait(120);
        QVERIFY(r.api.callCount("getRequest") - slowed <= 1);
        r.workspace.setWindowActive(true);
        QCOMPARE(r.chat.pollInterval(), 10);
        QTRY_VERIFY(r.api.callCount("getRequest") > slowed + 1); // at once, then fast again
    }

    void aBackgroundTabThatFinishesStillTellsTheLists() {
        Rig r;
        r.api.setRequests({runningRequest("01RUN")});
        r.workspace.openConversation("01RUN", "Rodando");
        QTRY_VERIFY(r.chat.activeRunning());
        r.workspace.requestNewTab();
        QSignalSpy changed(&r.workspace, &Workspace::tasksChanged);
        r.api.finishRequest("01RUN", "pronto");
        QTRY_COMPARE(changed.count(), 1);
        QVERIFY(!r.chat.tabs().first().toMap().value("running").toBool());
    }

    void turnsAreUpdatedInPlaceWhileTheTurnRuns() {
        Rig r;
        r.api.setRequests({runningRequest("01RUN")});
        r.workspace.openConversation("01RUN", "Rodando");
        QTRY_VERIFY(r.chat.activeRunning());
        auto *model = qobject_cast<TurnModel *>(r.chat.turnsModel());
        QSignalSpy reset(model, &QAbstractItemModel::modelReset);
        QSignalSpy changed(model, &QAbstractItemModel::dataChanged);
        r.api.finishRequest("01RUN", "pronto");
        QTRY_COMPARE(changed.count(), 1);
        QCOMPARE(reset.count(), 0);
        QCOMPARE(model->rowCount(), 1);
    }

    void openingATurnTraceIsRememberedPerTurn() {
        Rig r;
        r.api.setRequests({requestFrom(kRequestJson)});
        r.workspace.openConversation("01CHAT", "x");
        QTRY_COMPARE(r.chat.activeTurns().size(), 1);
        QVERIFY(!r.chat.activeTurns().first().toMap().value("traceOpen").toBool());
        r.chat.toggleTrace("turn-1");
        QVERIFY(r.chat.activeTurns().first().toMap().value("traceOpen").toBool());
        r.chat.toggleTrace("turn-1");
        QVERIFY(!r.chat.activeTurns().first().toMap().value("traceOpen").toBool());
    }

    void thePreviousTurnsOfTheUserKeepTheirChipsApart() {
        Rig r;
        RequestDto request = requestFrom(kRequestJson);
        request.turns.first().text = "@Notas (artefato:01A)\nresuma isto";
        r.api.setRequests({request});
        r.workspace.openConversation("01CHAT", "x");
        QTRY_COMPARE(r.chat.activeTurns().size(), 1);
        const QVariantMap turn = r.chat.activeTurns().first().toMap();
        QCOMPARE(turn.value("userText").toString(), QString("resuma isto"));
        QCOMPARE(turn.value("userChips").toList().first().toMap().value("name").toString(), QString("Notas"));
    }

    // ---- Cancel ----

    void cancelStopsTheRunningTurnAndTheListsAreTold() {
        Rig r;
        r.api.setRequests({runningRequest("01RUN")});
        r.workspace.openConversation("01RUN", "Rodando");
        QTRY_VERIFY(r.chat.activeRunning());
        QSignalSpy changed(&r.workspace, &Workspace::tasksChanged);
        r.chat.cancel();
        QTRY_COMPARE(r.api.callCount("cancelRequest"), 1);
        QCOMPARE(r.lastCall("cancelRequest").value("id").toString(), QString("01RUN"));
        QTRY_VERIFY(!r.chat.activeRunning());
        QCOMPARE(r.chat.activeTurns().last().toMap().value("status").toString(), QString("cancelled"));
        QVERIFY(changed.count() >= 1);
    }

    void cancelDoesNothingWhenNothingRuns() {
        Rig r;
        r.chat.cancel();
        QCOMPARE(r.api.callCount("cancelRequest"), 0);
    }

    // ---- Routes ----

    void aConversationKeepsItsRoute() {
        Rig r;
        r.api.setRequests({requestFrom(kRequestJson)}); // a model conversation
        r.workspace.openConversation("01CHAT", "x");
        QTRY_COMPARE(r.chat.route(), QString("model"));
        QVERIFY(r.chat.routeLocked());
        r.chat.cycleRoute();
        r.chat.chooseRoute("steps");
        QCOMPARE(r.chat.route(), QString("model"));
        // A new tab chooses again, and `hermes` is not a route any more.
        r.workspace.requestNewTab();
        QVERIFY(!r.chat.routeLocked());
        r.chat.chooseRoute("hermes");
        QCOMPARE(r.chat.route(), QString("steps"));
        r.chat.chooseRoute("model");
        QCOMPARE(r.chat.route(), QString("model"));
    }

    void aConversationOfTheRemovedHermesRouteGoesOnAsTheAssistente() {
        Rig r;
        QByteArray legacy = kRequestJson;
        legacy.replace(R"("route": "model")", R"("route": "hermes")");
        r.api.setRequests({requestFrom(legacy)});
        r.workspace.openConversation("01CHAT", "x");
        QTRY_COMPARE(r.chat.route(), QString("steps"));
        QVERIFY(r.chat.routeLocked());
        r.type("de novo");
        r.chat.send();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.lastCall("sendRequest").value("route").toString(), QString("steps"));
    }

    void cyclingTheRouteGoesAssistenteModelAndBack() {
        Rig r;
        QCOMPARE(r.chat.route(), QString("steps"));
        r.chat.cycleRoute();
        QCOMPARE(r.chat.route(), QString("model"));
        r.chat.cycleRoute();
        QCOMPARE(r.chat.route(), QString("steps"));
    }

    void aServerWithNoModelKeyMakesTheModelRouteUnavailable() {
        Rig r(false); // model/options answers 404
        QTRY_VERIFY(!r.chat.routes().at(1).toMap().value("available").toBool());
        QVERIFY(!r.chat.modelApplies());
        r.chat.chooseRoute("model");
        QCOMPARE(r.chat.route(), QString("steps"));
        r.chat.cycleRoute(); // skips the unavailable one
        QCOMPARE(r.chat.route(), QString("steps"));
    }

    void theModelRouteBeingOffIsLearnedFromTheSend() {
        Rig r;
        r.chat.chooseRoute("model");
        r.api.failNext("sendRequest", {ApiError::NotFound, 404, 0, {}});
        r.type("oi");
        r.chat.send();
        QTRY_COMPARE(r.chat.sendError(), QString("modelOff"));
        QCOMPARE(r.chat.draft(), QString("oi"));
        for (const QVariant &route : r.chat.routes())
            if (route.toMap().value("id") == "model")
                QVERIFY(!route.toMap().value("available").toBool());
        QVERIFY(!r.chat.canSend()); // that route is out
    }

    // ---- Attach list ----

    void theAttachListComesFromTheArtifactsEndpoint() {
        Rig r;
        r.api.setArtifactChoices({{"01A", "Notas", "text"}, {"01B", "Resumo", "email_summary"}});
        r.chat.loadAttachChoices();
        QTRY_COMPARE(r.chat.attachChoices().size(), 2);
        QCOMPARE(r.chat.attachChoices().last().toMap().value("type").toString(), QString("email_summary"));
        QVERIFY(!r.chat.attachLoading());
    }

    // ---- Over HTTP, on canned answers ----

    void theHttpClientSpeaksTheRequestsEndpoints() {
        HttpStub server;
        server.setHandler([](const HttpStub::Request &request) {
            const QByteArray turnless = R"j({"id":"01CHAT","kind":"chat","route":"model","status":"queued"})j";
            if (request.path == "/api/requests" && request.method == "POST")
                return HttpStub::Response{202, R"j({"requestId":"01CHAT"})j", {}};
            if (request.path == "/api/requests/model")
                return HttpStub::Response{202, turnless, {}};
            // The removed route: the server's default 404 answers a client that still calls it (not JSON on purpose).
            if (request.path == "/api/requests/hermes")
                return HttpStub::Response{404, "Cannot POST /api/requests/hermes", {}};
            if (request.path == "/api/requests/01CHAT" && request.method == "GET")
                return HttpStub::Response{200, kRequestJson, {}};
            if (request.path == "/api/requests/01CHAT/cancel")
                return HttpStub::Response{200, turnless, {}};
            if (request.path == "/api/requests/model/options")
                return HttpStub::Response{200, kOptionsJson, {}};
            if (request.path == "/api/artifacts?limit=20")
                return HttpStub::Response{200, R"j([{"id":"01A","name":"Notas","type":"text","data":{"body":"x"}}])j", {}};
            return HttpStub::Response{404, {}, {}};
        });
        HttpApiClient client(server.url());
        client.setSession({"access", "refresh", "01USER", "me@x.io", "Me", server.url()});

        auto sendOf = [](const QString &route) {
            SendRequest send;
            send.route = route;
            send.userId = "01USER";
            send.text = "oi";
            send.clientMessageId = "msg-1";
            send.model = {"anthropic", "claude-opus-5-5", "high"};
            send.contextScreen = "artifact";
            send.contextEntityId = "01A";
            return send;
        };

        std::optional<ApiReply<RequestDto>> steps, model, got, cancelled;
        client.sendRequest(sendOf("steps"), [&](const ApiReply<RequestDto> &r) { steps = r; });
        QTRY_VERIFY(steps.has_value());
        QVERIFY(steps->ok());
        QCOMPARE(steps->value.id, QString("01CHAT"));
        const auto stepsBody = QJsonDocument::fromJson(server.requestsTo("/api/requests").first().body).object();
        QCOMPARE(stepsBody.value("userId").toString(), QString("01USER"));
        QCOMPARE(stepsBody.value("clientMessageId").toString(), QString("msg-1"));
        QCOMPARE(stepsBody.value("model").toObject().value("effort").toString(), QString("high"));
        QCOMPARE(stepsBody.value("context").toObject().value("entityId").toString(), QString("01A"));
        QVERIFY(!stepsBody.contains("sessionId")); // none yet

        client.sendRequest(sendOf("model"), [&](const ApiReply<RequestDto> &r) { model = r; });
        QTRY_VERIFY(model.has_value());
        QCOMPARE(model->value.route, QString("model"));
        const auto modelBody = QJsonDocument::fromJson(server.requestsTo("/api/requests/model").first().body).object();
        QCOMPARE(modelBody.value("model").toObject().value("model").toString(), QString("claude-opus-5-5"));
        QVERIFY(!modelBody.contains("context"));
        // No route of the desktop reaches the removed `/api/requests/hermes`.
        QVERIFY(server.requestsTo("/api/requests/hermes").isEmpty());

        client.getRequest("01CHAT", [&](const ApiReply<RequestDto> &r) { got = r; });
        QTRY_VERIFY(got.has_value());
        QCOMPARE(got->value.turns.size(), 1);
        QCOMPARE(got->value.turns.first().traceEntries.first().label, QString("Executou um comando"));

        client.cancelRequest("01CHAT", [&](const ApiReply<RequestDto> &r) { cancelled = r; });
        QTRY_VERIFY(cancelled.has_value());
        const auto cancel = server.requestsTo("/api/requests/01CHAT/cancel").first();
        QCOMPARE(cancel.method, QByteArray("POST"));
        QVERIFY(cancel.body.isEmpty());
        QVERIFY(!cancel.headers.contains("content-type"));
        QVERIFY(cancel.headers.value("authorization").endsWith("access"));

        std::optional<ApiReply<ModelOptions>> options;
        client.modelOptions([&](const ApiReply<ModelOptions> &r) { options = r; });
        QTRY_VERIFY(options.has_value());
        QCOMPARE(options->value.effortsOf({"openai", "gpt-x", {}}), QStringList({"low", "medium", "high", "max"}));
        QCOMPARE(options->value.defaults.model, QString("claude-haiku-5-5"));
        QCOMPARE(options->value.choices().size(), 3);

        std::optional<ApiReply<QList<ArtifactChoice>>> artifacts;
        client.listArtifactChoices([&](const ApiReply<QList<ArtifactChoice>> &r) { artifacts = r; });
        QTRY_VERIFY(artifacts.has_value());
        QCOMPARE(artifacts->value.first().name, QString("Notas"));
    }
};

QTEST_MAIN(ChatTests)
#include "chat_tests.moc"

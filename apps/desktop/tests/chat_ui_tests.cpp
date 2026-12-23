#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

// The conversation of api-notes.md §2.5, with a bash trace entry and an artifact.
const char *const kConversation = R"json({
  "id": "01CHAT", "kind": "chat", "route": "steps", "status": "completed", "title": "Planejar migracao",
  "project": {"id": "01PROJ", "name": "diario", "personal": true}, "turnId": "turn-1",
  "turns": [{
    "id": "turn-1", "route": "steps", "status": "completed", "text": "liste os arquivos",
    "message": "Pronto, **tudo certo**.",
    "entities": [{"kind": "artifact", "id": "01ART", "name": "Resumo", "artifactType": "text", "operation": "create"}],
    "trace": {"status": "done", "durationMs": 2200, "fields": [],
      "entries": [{"id": "e1", "kind": "tool", "label": "Executou um comando", "source": "bash", "summary": "ls -la", "status": "done", "durationMs": 120},
                  {"id": "e2", "kind": "answer", "label": "Respondeu", "source": "model", "summary": "ok", "status": "done"}]},
    "answeredBy": {"provider": "anthropic", "model": "claude-haiku-5-5"}
  }]
})json";

RequestDto running(const QString &id) {
    RequestDto request;
    request.id = id;
    request.kind = "chat";
    request.route = "steps";
    request.status = "running";
    request.title = "Em andamento";
    request.project = {"01PROJ", "diario", true};
    Turn turn;
    turn.id = "turn-" + id;
    turn.route = "steps";
    turn.status = "running";
    turn.text = "faca algo";
    request.turns << turn;
    return request;
}

} // namespace

// The chat column in the real window: tabs, turns, trace, references and the
// composer, against the fake server.
class ChatUiTests : public QObject {
    Q_OBJECT

    static ModelOptions options() {
        return ModelOptions::fromJson(QJsonDocument::fromJson(R"j({
          "companies":[
            {"id":"anthropic","name":"Anthropic","models":[
              {"id":"anthropic/claude-haiku-5-5","name":"Haiku 5.5","connections":[{"provider":"anthropic","name":"Anthropic","model":"claude-haiku-5-5","efforts":["low","medium","high"],"fast":false,"ultracode":false}]},
              {"id":"anthropic/claude-opus-5-5","name":"Opus 5.5","connections":[{"provider":"anthropic","name":"Anthropic","model":"claude-opus-5-5","efforts":["low","medium","high"],"fast":false,"ultracode":false}]}]},
            {"id":"openai","name":"OpenAI","models":[
              {"id":"openai/gpt-x","name":"GPT X","connections":[{"provider":"openai","name":"OpenAI","model":"gpt-x","efforts":["low","medium","high"],"fast":false,"ultracode":false}]},
              {"id":"openai/gpt-y","name":"GPT Y","connections":[
                {"provider":"openai","name":"OpenAI","model":"gpt-y","efforts":["low","medium","high"],"fast":false,"ultracode":false},
                {"provider":"openrouter","name":"OpenRouter","model":"openai/gpt-y","efforts":["low","medium","high"],"fast":false,"ultracode":false}]}]}],
          "default":{"provider":"anthropic","model":"claude-haiku-5-5","effort":"medium"}})j").object());
    }

    // A window on the fake server, signed in, with one finished and one running conversation.
    static bool open(Harness &h) {
        h.api.setModelOptions(options());
        h.api.setRequests({RequestDto::fromJson(QJsonDocument::fromJson(kConversation).object()), running("01RUN")});
        h.api.setArtifactChoices({{"01ART1", "Notas de estudo", "text"}, {"01ART2", "Plano", "text"}});
        h.chat.setPollInterval(20);
        return h.load() && h.signIn();
    }

    static void typeInComposer(Harness &h, const QString &text) {
        h.click(h.find("composerInput"));
        h.type(text);
    }

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theChatColumnHasTabsAStreamAndAComposerAndNoStatusBar() {
        Harness h;
        QVERIFY(open(h));
        QTRY_VERIFY(h.shown("chatTabs"));
        QVERIFY(h.shown("chatStream"));
        QVERIFY(h.shown("composer"));
        QVERIFY(h.shown("chatWelcome")); // an empty tab
        QVERIFY(h.shown("chatTab_0"));
        // None of the old chrome: no status strip, no chat / "Ver tarefa" / review buttons.
        for (const char *gone : {"chatStatusBar", "chatButton", "viewTaskButton", "reviewButtons"})
            QVERIFY(!h.find(gone));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void plusAndAltTOpenNewEmptyTabsAndCtrlWClosesTheFront() {
        Harness h;
        QVERIFY(open(h));
        // Both ask for the Project first (ticket 285); the tab comes when the flow ends (Enter takes
        // the project chosen). An empty tab in front is reused, so this one has something typed in it.
        h.api.setProjects({{"01PROJ", "diario", true}});
        typeInComposer(h, "rascunho");
        h.click(h.find("newTabButton"));
        QTRY_VERIFY(h.shown("newChatProject-0"));
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("chatTab_1"));
        QVERIFY(!h.shown("newChat"));
        typeInComposer(h, "outro rascunho");
        h.key(Qt::Key_T, Qt::AltModifier);
        QTRY_VERIFY(h.shown("newChatProject-0"));
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("chatTab_2"));
        QCOMPARE(h.chat.tabs().size(), 3);
        h.key(Qt::Key_W, Qt::ControlModifier);
        QTRY_VERIFY(!h.find("chatTab_2"));
        QCOMPARE(h.chat.tabs().size(), 2);
        // A tab's own x closes it too.
        h.click(h.find("chatTabClose_1"));
        QTRY_VERIFY(!h.find("chatTab_1"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void clickingATabBringsItsConversationUp() {
        Harness h;
        QVERIFY(open(h));
        h.workspace.openConversation("01CHAT", "Planejar migracao");
        h.workspace.requestNewTab();
        h.workspace.openConversation("01RUN", "Em andamento");
        QTRY_VERIFY(h.shown("chatTab_1"));
        QCOMPARE(h.chat.activeConversationId(), QString("01RUN"));
        h.click(h.find("chatTab_0"));
        QTRY_COMPARE(h.chat.activeConversationId(), QString("01CHAT"));
        QCOMPARE(h.workspace.activeConversationId(), QString("01CHAT"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aConversationShowsItsTurnsAndWhoAnswered() {
        Harness h;
        QVERIFY(open(h));
        h.workspace.openConversation("01CHAT", "Planejar migracao");
        QTRY_VERIFY(h.shown("turnMessage"));
        QVERIFY(h.shown("turnUser"));
        QVERIFY(!h.shown("chatWelcome"));
        QCOMPARE(h.find("turnAuthor")->property("text").toString(), QString("Assistant · claude-haiku-5-5 · 2.2 s"));
        QVERIFY(h.find("turnMessage")->property("text").toString().contains("tudo certo"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    // S32a: a conversation of agents.db has no task behind it; the left bar lists it from GET /api/requests and
    // its row opens it by the conversation id (GET /api/requests/{id}).
    void aRunBackedConversationOfTheListOpensByItsConversationId() {
        Harness h;
        QVERIFY(open(h));
        QJsonObject listed = QJsonDocument::fromJson(kConversation).object();
        listed.insert("id", "01CONV");
        listed.insert("situation", "to_review");
        h.api.setRequests({RequestDto::fromJson(listed)}); // and no setTasks: nothing is a task
        h.tasks.refresh();
        QTRY_VERIFY(h.shown("taskRow-01CONV"));
        QTest::qWait(30); // the layout of the row
        h.click(h.find("taskRow-01CONV"));
        QTRY_COMPARE(h.chat.activeConversationId(), QString("01CONV"));
        QTRY_VERIFY(h.shown("turnMessage"));
        QVERIFY(h.find("turnMessage")->property("text").toString().contains("tudo certo"));
        bool askedById = false;
        for (const auto &call : h.api.calls())
            askedById = askedById || (call.method == "getRequest" && call.args.value("id").toString() == "01CONV");
        QVERIFY(askedById);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theTraceIsCollapsedUntilItsButtonIsClicked() {
        Harness h;
        QVERIFY(open(h));
        h.workspace.openConversation("01CHAT", "Planejar migracao");
        QTRY_VERIFY(h.shown("turnTraceToggle"));
        QVERIFY(!h.shown("turnTrace"));
        h.click(h.find("turnTraceToggle"));
        QTRY_VERIFY(h.shown("turnTrace"));
        QVERIFY(h.shown("traceLine"));
        h.click(h.find("turnTraceToggle"));
        QTRY_VERIFY(!h.shown("turnTrace"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void referencesOpenTheirPanels() {
        Harness h;
        QVERIFY(open(h));
        QSignalSpy artifact(&h.workspace, &Workspace::artifactRequested);
        h.workspace.openConversation("01CHAT", "Planejar migracao");
        QTRY_VERIFY(h.shown("turnRef_01ART"));
        QVERIFY(h.shown("turnRef_terminal"));
        h.click(h.find("turnRef_terminal"));
        QCOMPARE(h.workspace.drawerTool(), QString("terminal"));
        h.click(h.find("turnRef_01ART"));
        QCOMPARE(h.workspace.drawerTool(), QString("artifacts"));
        QCOMPARE(artifact.count(), 1);
        QCOMPARE(artifact.first().first().toString(), QString("01ART"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void enterSendsAndShiftEnterBreaksTheLine() {
        Harness h;
        QVERIFY(open(h));
        QSignalSpy changed(&h.workspace, &Workspace::tasksChanged);
        typeInComposer(h, "ola");
        h.key(Qt::Key_Return, Qt::ShiftModifier);
        h.type("mundo");
        QCOMPARE(h.chat.draft(), QString("ola\nmundo"));
        QCOMPARE(h.api.callCount("sendRequest"), 0);
        h.key(Qt::Key_Return);
        QTRY_COMPARE(h.api.callCount("sendRequest"), 1);
        QString sentText;
        for (const auto &call : h.api.calls())
            if (call.method == "sendRequest")
                sentText = call.args.value("text").toString();
        QCOMPARE(sentText, QString("ola\nmundo"));
        // The box empties, the message is in the stream and the lists are told.
        QTRY_COMPARE(h.find("composerInput")->property("text").toString(), QString());
        QTRY_VERIFY(h.shown("turnUser"));
        QTRY_COMPARE(changed.count(), 1);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void sendStaysDisabledWhileTheBoxIsEmpty() {
        Harness h;
        QVERIFY(open(h));
        QTRY_VERIFY(h.shown("composerSend"));
        QVERIFY(h.find("composerSend")->opacity() < 0.5);
        h.click(h.find("composerSend"));
        h.key(Qt::Key_Return);
        QCOMPARE(h.api.callCount("sendRequest"), 0);
        typeInComposer(h, "x");
        QTRY_VERIFY(h.find("composerSend")->opacity() > 0.9);
        h.click(h.find("composerSend"));
        QTRY_COMPARE(h.api.callCount("sendRequest"), 1);
    }

    void aRunningTurnShowsCancelAndCancelStopsIt() {
        Harness h;
        QVERIFY(open(h));
        h.workspace.openConversation("01RUN", "Em andamento");
        QTRY_VERIFY(h.shown("composerCancel"));
        QTRY_VERIFY(h.shown("turnWorking"));
        h.click(h.find("composerCancel"));
        QTRY_COMPARE(h.api.callCount("cancelRequest"), 1);
        QTRY_VERIFY(!h.shown("composerCancel"));
        QTRY_VERIFY(h.shown("turnFailure"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theRunningTabPulsesAndASentMessageFinishesIntoItsAnswer() {
        Harness h;
        QVERIFY(open(h));
        typeInComposer(h, "pergunta");
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("turnWorking"));
        QTRY_VERIFY(!h.chat.activeConversationId().isEmpty());
        h.api.finishRequest(h.chat.activeConversationId(), "a resposta");
        QTRY_VERIFY(h.shown("turnMessage"));
        QTRY_VERIFY(!h.shown("turnWorking"));
        QCOMPARE(h.find("turnMessage")->property("text").toString(), QString("a resposta"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theRouteChipCyclesInANewTabAndIsLockedInAConversation() {
        Harness h;
        QVERIFY(open(h));
        auto *route = h.find("composerRoute");
        QVERIFY(route);
        h.click(route);
        QTRY_COMPARE(h.chat.route(), QString("model"));
        QVERIFY(h.shown("composerModel"));
        QVERIFY(h.shown("composerEffort"));
        h.workspace.openConversation("01CHAT", "Planejar migracao");
        QTRY_VERIFY(h.chat.routeLocked());
        h.click(h.find("composerRoute"));
        QCOMPARE(h.chat.route(), QString("steps"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void effortAndModelCanBeChosen() {
        Harness h;
        QVERIFY(open(h));
        QTRY_COMPARE(h.chat.effort(), QString("medium"));
        // The chips appear with the options: until the row is laid out they sit on top of the route's.
        const auto laidOutBesideTheRoute = [&h](const char *name) {
            QQuickItem *route = h.find("composerRoute"), *chip = h.find(name);
            return route && chip && chip->mapToScene({}).x() >= route->mapToScene({}).x() + route->width();
        };
        QTRY_VERIFY(laidOutBesideTheRoute("composerEffort") && laidOutBesideTheRoute("composerModel"));
        h.click(h.find("composerEffort"));
        QTRY_COMPARE(h.chat.effort(), QString("high"));
        h.click(h.find("composerModel"));
        QCOMPARE(h.chat.route(), QString("steps"));
        QTRY_VERIFY(h.shown("modelOption_gpt-x"));
        QVERIFY(!h.find("modelOption_claude-opus-5-5")); // the server's Claude is not offered in a new chat
        QTest::qWait(60);
        h.click(h.find("modelOption_gpt-x"));
        QTRY_COMPARE(h.chat.modelChoice().value("model").toString(), QString("gpt-x"));
        QTRY_VERIFY(!h.shown("modelPopover"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theModelListIsByCompanyAndOffersTheConnectionsOfTheChosenModel() {
        Harness h;
        QVERIFY(open(h));
        QTRY_COMPARE(h.chat.effort(), QString("medium"));
        QTRY_VERIFY(h.shown("composerModel"));
        QTest::qWait(60);
        h.click(h.find("composerModel"));
        QTRY_VERIFY(h.shown("modelCompany_openai"));
        QCOMPARE(h.find("modelCompany_openai")->property("text").toString(), QString("OpenAI"));
        QVERIFY(!h.shown("modelCompany_anthropic")); // nothing of it is offered in a new chat
        QVERIFY(!h.shown("modelConnection_openrouter")); // only under the chosen model
        QTest::qWait(60);
        h.click(h.find("modelOption_gpt-y"));
        QTRY_COMPARE(h.chat.modelChoice().value("model").toString(), QString("gpt-y"));
        QCOMPARE(h.chat.modelChoice().value("provider").toString(), QString("openai")); // the preferred one
        QTRY_VERIFY(h.shown("modelConnection_openrouter"));
        QVERIFY(h.shown("modelPopover")); // still open, to say by which connection
        QTest::qWait(60);
        h.click(h.find("modelConnection_openrouter"));
        QTRY_COMPARE(h.chat.modelChoice().value("provider").toString(), QString("openrouter"));
        QCOMPARE(h.chat.modelChoice().value("model").toString(), QString("openai/gpt-y"));
        QTRY_VERIFY(!h.shown("modelPopover"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theConnectionsOfAModelAtTheFootOfTheListComeIntoView() {
        Harness h;
        // Five models of one connection, then one of two, which ends where the list's box does.
        ModelOptions long_;
        ModelCompany company{"openai", "OpenAI", {}};
        for (int i = 1; i <= 5; ++i)
            company.models << CompanyModel{QString("GPT %1").arg(i), {{"openai", "OpenAI", QString("gpt-%1").arg(i), {"low"}}}};
        company.models << CompanyModel{"GPT Y", {{"openai", "OpenAI", "gpt-y", {"low"}}, {"openrouter", "OpenRouter", "openai/gpt-y", {"low"}}}};
        long_.companies = {company};
        long_.defaults = {"openai", "gpt-1", "low"};
        h.api.setModelOptions(long_);
        QVERIFY(h.load() && h.signIn());
        QTRY_VERIFY(h.shown("composerRoute"));
        h.chat.chooseRoute("model");
        QTRY_VERIFY(h.shown("composerModel"));
        QTest::qWait(60);
        h.click(h.find("composerModel"));
        QTRY_VERIFY(h.shown("modelOption_gpt-y"));
        QTest::qWait(60);
        h.click(h.find("modelOption_gpt-y"));
        QTRY_VERIFY(h.shown("modelConnection_openrouter"));
        const auto inside = [&h] {
            QQuickItem *list = h.find("modelList"), *chip = h.find("modelConnection_openrouter");
            const qreal bottom = chip->mapToItem(list, QPointF(0, chip->height())).y();
            return bottom > 0 && bottom <= list->height();
        };
        QTest::qWait(100); // the positioners lay the pills out after the tap
        QTRY_VERIFY(inside());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aTurnShowsTheAgentThatAnswered() {
        Harness h;
        QVERIFY(open(h));
        h.api.setRequests({RequestDto::fromJson(QJsonDocument::fromJson(
            R"j({"id":"01AGT","kind":"chat","route":"steps","status":"completed","title":"Contas",
              "project":{"id":"01PROJ","name":"diario","personal":true},
              "turns":[{"id":"t1","route":"steps","status":"completed","text":"quais contas vencem","message":"Luz e internet.",
                "agent":{"id":"01A","name":"Financas","icon":"wallet"}}]})j").object())});
        h.workspace.openConversation("01AGT", "Contas");
        QTRY_VERIFY(h.shown("turnAgent"));
        QCOMPARE(h.find("turnAgent")->property("text").toString(), QString("Financas"));
        // A turn of the conversation itself has no name on top.
        h.workspace.openConversation("01CHAT", "Planejar migracao");
        QTRY_COMPARE(h.chat.activeConversationId(), QString("01CHAT"));
        QTRY_VERIFY(h.shown("turnMessage"));
        QTRY_VERIFY(!h.shown("turnAgent"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theAttachListAddsAndRemovesChips() {
        Harness h;
        QVERIFY(open(h));
        h.click(h.find("composerAttach"));
        QTRY_VERIFY(h.shown("attachPopover"));
        QTRY_VERIFY(h.shown("attachOption_01ART1"));
        QTest::qWait(60);
        h.click(h.find("attachOption_01ART1"));
        QTRY_VERIFY(h.shown("composerChip_01ART1"));
        QTest::qWait(60); // let the layout settle before clicking
        QVERIFY(!h.shown("attachPopover"));
        QCOMPARE(h.chat.chips().size(), 1);
        h.click(h.find("composerChipRemove_01ART1"));
        QTRY_VERIFY(!h.find("composerChip_01ART1"));
        QVERIFY(h.chat.chips().isEmpty());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void anAtAtTheStartOfAWordOpensTheListAndAChipArrivesFromTheWorkspace() {
        Harness h;
        QVERIFY(open(h));
        typeInComposer(h, "veja ");
        h.key(Qt::Key_At);
        QTRY_VERIFY(h.shown("attachPopover"));
        QCOMPARE(h.chat.draft(), QString("veja ")); // the "@" itself is not typed
        h.workspace.attachArtifact("01ART2", "Plano");
        QTRY_VERIFY(h.shown("composerChip_01ART2"));
    }

    void eachTabKeepsItsDraftInTheBox() {
        Harness h;
        QVERIFY(open(h));
        typeInComposer(h, "rascunho");
        h.workspace.requestNewTab();
        QTRY_COMPARE(h.find("composerInput")->property("text").toString(), QString());
        h.click(h.find("chatTab_0"));
        QTRY_COMPARE(h.find("composerInput")->property("text").toString(), QString("rascunho"));
    }

    void aFailedSendSaysSoInTheComposer() {
        Harness h;
        QVERIFY(open(h));
        h.api.failNext("sendRequest", {ApiError::Unavailable, 503, 0, {}});
        typeInComposer(h, "oi");
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("composerError"));
        QCOMPARE(h.find("composerInput")->property("text").toString(), QString("oi"));
    }
};

QTEST_MAIN(ChatUiTests)
#include "chat_ui_tests.moc"

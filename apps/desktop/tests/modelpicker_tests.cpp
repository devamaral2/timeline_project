#include <QJsonDocument>
#include <QSignalSpy>
#include <QtTest>

#include "chat.h"
#include "fakeapiclient.h"
#include "sessionstore.h"

namespace {

const char *const kOptions = R"json({
  "companies": [
    {"id": "anthropic", "name": "Anthropic", "models": [
      {"id": "anthropic/claude-opus", "name": "Claude Opus", "connections": [
        {"provider": "claude_code", "name": "Claude (local)", "model": "opus", "efforts": ["low", "medium", "high"], "fast": true, "ultracode": true},
        {"provider": "anthropic", "name": "Anthropic", "model": "claude-opus", "efforts": ["low", "high"], "fast": false, "ultracode": false, "default": true}]}]},
    {"id": "openai", "name": "OpenAI", "models": [
      {"id": "openai/gpt-x", "name": "GPT X", "connections": [
        {"provider": "openai", "name": "OpenAI", "model": "gpt-x", "efforts": ["low", "medium", "high"], "fast": false, "ultracode": false}]},
      {"id": "openai/gpt-y", "name": "GPT Y", "connections": [
        {"provider": "openai", "name": "OpenAI", "model": "gpt-y", "efforts": [], "fast": false, "ultracode": false}]}]}],
  "default": {"provider": "openai", "model": "gpt-x", "effort": "medium"}
})json";

ModelOptions options() {
    return ModelOptions::fromJson(QJsonDocument::fromJson(kOptions).object());
}

// The same, with a computer of the person: the server names its connection after it, and its model thinks or does not (ADR 0107).
ModelOptions optionsWithComputer() {
    ModelOptions with = options();
    ModelCompany company{"prism-ml", "Prism ML", {}};
    ModelConnection connection;
    connection.provider = "machine-m1";
    connection.name = "notebook";
    connection.model = "bonsai-2-9b";
    connection.efforts = {"none", "medium"};
    company.models << CompanyModel{"prism-ml/bonsai-2-9b", "Bonsai 2 9B", {connection}};
    with.companies << company;
    return with;
}

RequestDto conversation(const QString &id, const QString &route, const ModelChoice &model = {}) {
    RequestDto request;
    request.id = id;
    request.kind = "chat";
    request.route = route;
    request.status = "completed";
    request.title = "Conversa " + id;
    request.project = {"01PROJ", "diario", true};
    request.model = model;
    Turn turn;
    turn.id = "turn-" + id;
    turn.route = route;
    turn.status = "completed";
    turn.text = "pergunta";
    request.turns << turn;
    return request;
}

struct Rig {
    FakeApiClient api{"https://fake.invalid"};
    MemorySessionStore store;
    QTemporaryDir dir;
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};
    Session session{&api, &store, &settings, "https://fake.invalid"};
    Workspace workspace;
    Chat chat{&api, &session, &workspace};
    ModelPicker *picker = chat.picker();

    explicit Rig(bool withModels = true) {
        if (withModels)
            api.setModelOptions(options());
        api.setAccount({"01USER00000000000000000000", "me@x.io", "Me"}, "right");
        picker->setSettings(&settings);
        store.put({"stored-access", "stored-refresh", "01USER00000000000000000000", "me@x.io", "Me", session.baseUrl()});
    }
    void signIn() {
        session.restore();
        static_cast<void>(QTest::qWaitFor([this] { return picker->status() == "ready" || picker->status() == "off" || picker->status() == "error"; }, 5000));
        chat.setPollInterval(10);
    }
    void say(const QString &text) {
        chat.setDraft(text);
        chat.send();
    }
    QVariantMap last(const QString &method) const {
        for (int i = int(api.calls().size()) - 1; i >= 0; --i)
            if (api.calls()[i].method == method)
                return api.calls()[i].args;
        return {};
    }
    QString chosenModel() const { return picker->current().value("name").toString(); }
    QVariantMap row(const QString &field, const QVariant &value) const {
        for (const QVariant &item : picker->rows())
            if (item.toMap().value(field) == value)
                return item.toMap();
        return {};
    }
    QStringList tabs() const {
        QStringList ids;
        for (const QVariant &item : picker->strip())
            ids << item.toMap().value("id").toString();
        return ids;
    }
};

} // namespace

// Which model answers, and the route each message takes for it, as on the web.
class ModelPickerTests : public QObject {
    Q_OBJECT

private slots:
    // ---- The route of a message ----

    void aNewConversationStartsOnTheDefaultWithTheAssistant() {
        Rig r;
        r.signIn();
        QCOMPARE(r.chosenModel(), QString("GPT X"));
        QCOMPARE(r.chat.route(), QString("steps"));
        r.say("oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("route").toString(), QString("steps"));
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("model").toString(), QString("gpt-x"));
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("effort").toString(), QString("medium"));
    }

    void theClaudeOfTheSubscriptionGoesByTheRouteOfTheModel() {
        Rig r;
        r.signIn();
        r.picker->show();
        r.picker->showBlock("claude_code");
        r.picker->pickModel("anthropic/claude-opus");
        r.picker->setLevel("high");
        r.picker->setSwitch("fast", true);
        r.picker->close();
        QCOMPARE(r.chat.route(), QString("model"));
        r.say("oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap sent = r.last("sendRequest");
        QCOMPARE(sent.value("route").toString(), QString("model"));
        QCOMPARE(sent.value("model").toMap().value("provider").toString(), QString("claude_code"));
        QCOMPARE(sent.value("model").toMap().value("effort").toString(), QString("high"));
        QCOMPARE(sent.value("model").toMap().value("fast").toBool(), true);
        QVERIFY(!sent.value("model").toMap().value("ultracode").toBool());
    }

    void aMessageSentBeforeTheModelsAreReadWaitsForThem() {
        Rig r;
        r.api.failNext("modelOptions", {ApiError::Network, 0, 0, {}});
        r.signIn();
        QCOMPARE(r.picker->status(), QString("error"));
        r.api.holdReplies(true);
        r.picker->read();
        r.say("oi");
        QTest::qWait(30);
        QCOMPARE(r.api.callCount("sendRequest"), 0);
        QVERIFY(r.chat.sending());
        r.api.holdReplies(false);
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("model").toString(), QString("gpt-x"));
    }

    void withNoProviderTheAssistantGoesWithoutAModel() {
        Rig r(false);
        r.api.setFreeUsage({"limited", "m", 10, 0});
        r.signIn();
        QCOMPARE(r.picker->status(), QString("off"));
        QTRY_COMPARE(r.picker->statusText(), ModelRules::chatOffText({"limited", "m", 10, 0}));
        r.say("oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("route").toString(), QString("steps"));
        QVERIFY(!r.last("sendRequest").contains("model"));
        // Model mode says why, and keeps what was written.
        QTRY_VERIFY(!r.chat.sending());
        r.say("/claude oi");
        QTRY_COMPARE(r.chat.sendError(), QString("modelOff"));
        QCOMPARE(r.chat.draft(), QString("/claude oi"));
        QCOMPARE(r.api.callCount("sendRequest"), 1);
    }

    void theCommandsEnterAndLeaveModelMode() {
        Rig r;
        r.signIn();
        r.say("/claude");
        QCOMPARE(r.chat.draft(), QString());
        QCOMPARE(r.chat.notice(),
                 QString("Now you are talking to Claude Opus (Anthropic). Write /app to go back to the agenda's assistant."));
        QCOMPARE(r.chat.route(), QString("model"));
        QCOMPARE(r.api.callCount("sendRequest"), 0);
        r.say("/openai o que tenho hoje?");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("route").toString(), QString("model"));
        QCOMPARE(r.last("sendRequest").value("text").toString(), QString("o que tenho hoje?"));
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("provider").toString(), QString("openai"));
        QCOMPARE(r.chat.notice(), QString());
        QTRY_VERIFY(!r.chat.activeConversationId().isEmpty() && !r.chat.sending());

        r.say("/app");
        QCOMPARE(r.chat.notice(), QString("Back to the agenda's assistant."));
        r.say("e amanhã?");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 2);
        QCOMPARE(r.last("sendRequest").value("route").toString(), QString("steps"));
    }

    void aCommandOfAProviderThePersonDoesNotHaveSaysSo() {
        Rig r;
        r.signIn();
        r.say("/openrouter oi");
        QCOMPARE(r.chat.sendError(), QString("refused"));
        QCOMPARE(r.chat.sendErrorText(), ModelRules::providerOffText("openrouter"));
        QCOMPARE(r.chat.route(), QString("steps"));
        QCOMPARE(r.api.callCount("sendRequest"), 0);
    }

    void aProviderCommandBringsBackTheRefusalToCollectData() {
        ModelOptions with = options();
        ModelConnection connection;
        connection.provider = "openrouter";
        connection.name = "OpenRouter";
        connection.model = "openai/gpt-x";
        connection.efforts = {"low", "medium"};
        connection.noDataCollection = true;
        with.companies[1].models[0].connections << connection;
        Rig r(false);
        r.api.setModelOptions(with);
        r.signIn();
        r.picker->show();
        r.picker->pickConnection("openrouter");
        r.picker->setSwitch("noDataCollection", true);
        r.picker->close();
        r.say("/claude");
        r.say("/openrouter oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap sent = r.last("sendRequest").value("model").toMap();
        QCOMPARE(sent.value("provider").toString(), QString("openrouter"));
        QCOMPARE(sent.value("noDataCollection").toBool(), true);
    }

    void theModelRouteBeingOffIsLearnedFromTheSend() {
        Rig r;
        r.signIn();
        r.say("/modelo");
        r.api.failNext("sendRequest", {ApiError::NotFound, 404, 0, {}});
        r.say("oi");
        QTRY_COMPARE(r.chat.sendError(), QString("modelOff"));
        QCOMPARE(r.chat.draft(), QString("oi"));
        QCOMPARE(r.picker->status(), QString("off"));
        QCOMPARE(r.chat.route(), QString("steps")); // out of the mode
    }

    void theLinkOfAVideoGoesToTheTranscription() {
        Rig r;
        r.signIn();
        r.say("https://youtu.be/dQw4w9WgXcQ");
        QTRY_COMPARE(r.api.callCount("requestTranscription"), 1);
        QTRY_VERIFY(r.chat.notice().startsWith("The video is in the transcription queue."));
        QCOMPARE(r.chat.draft(), QString());
        r.say("https://youtu.be/dQw4w9WgXcQ");
        QTRY_VERIFY(r.chat.notice().startsWith("This video was already"));
        QCOMPARE(r.api.callCount("sendRequest"), 0);
        QVERIFY(r.chat.activeConversationId().isEmpty());
    }

    void sensitiveDataIsSentOnlyAfterThePersonReadsTheWarning() {
        Rig r;
        r.signIn();
        const ApiError refusal{ApiError::Invalid, 422, 0, "A mensagem parece ter um CPF.", "sensitive_data"};
        r.api.failNext("sendRequest", refusal);
        r.say("meu cpf");
        QTRY_COMPARE(r.chat.sendError(), QString("sensitive"));
        QCOMPARE(r.chat.sendErrorText(), QString("A mensagem parece ter um CPF."));
        QCOMPARE(r.chat.draft(), QString("meu cpf"));
        QVERIFY(!r.last("sendRequest").contains("allowSensitive"));
        // Another text is another message: the consent was for the one refused.
        r.chat.setDraft("meu cpf e o rg");
        QCOMPARE(r.chat.sendError(), QString());
        r.chat.sendAnyway();
        QCOMPARE(r.api.callCount("sendRequest"), 1);

        r.api.failNext("sendRequest", refusal);
        r.chat.send();
        QTRY_COMPARE(r.chat.sendError(), QString("sensitive"));
        r.chat.sendAnyway();
        QTRY_COMPARE(r.api.callCount("sendRequest"), 3);
        QCOMPARE(r.last("sendRequest").value("allowSensitive").toBool(), true);
        QTRY_COMPARE(r.chat.activeTurns().size(), 1);
    }

    void theServersWordsShowForARefusalOnlyItExplains() {
        Rig r;
        r.signIn();
        r.api.failNext("sendRequest", {ApiError::Conflict, 409, 0, "Falta a chave da OpenAI.", "model_key_missing"});
        r.say("oi");
        QTRY_COMPARE(r.chat.sendError(), QString("refused"));
        QCOMPARE(r.chat.sendErrorText(), QString("Falta a chave da OpenAI."));
        for (const char *code : {"machine_offline", "machine_failed"}) {
            r.api.failNext("sendRequest", {ApiError::Conflict, 409, 0, "O computador está desligado.", code});
            r.chat.send();
            QTRY_COMPARE(r.chat.sendErrorText(), QString("O computador está desligado."));
        }
        // Any other text of a server is not shown as it comes.
        r.api.failNext("sendRequest", {ApiError::Invalid, 400, 0, "stack trace", "other"});
        r.chat.send();
        QTRY_COMPARE(r.chat.sendError(), QString("invalid"));
        QCOMPARE(r.chat.sendErrorText(), QString());
    }

    // ---- The models of the person's computers (ADR 0107) ----

    void aModelOfAComputerIsAConnectionLikeAnyOther() {
        Rig r(false);
        r.api.setModelOptions(optionsWithComputer());
        r.signIn();
        r.picker->show();
        QVERIFY(r.tabs().contains("machine-m1"));
        r.picker->showBlock("machine-m1");
        r.picker->pickModel("prism-ml/bonsai-2-9b");
        QCOMPARE(r.chosenModel(), QString("Bonsai 2 9B"));
        for (const QVariant &tab : r.picker->strip())
            if (tab.toMap().value("id") == "machine-m1")
                QCOMPARE(tab.toMap().value("mark").toString(), QString()); // a computer has no brand
        QCOMPARE(r.chat.route(), QString("steps"));
        r.say("oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap model = r.last("sendRequest").value("model").toMap();
        QCOMPARE(model.value("provider").toString(), QString("machine-m1"));
        QCOMPARE(model.value("model").toString(), QString("bonsai-2-9b"));
        QCOMPARE(r.last("sendRequest").value("route").toString(), QString("steps"));
    }

    // Asked for from the models screen, before the server knows the model is here: it is what goes, never another in its place.
    void aModelAskedForFromTheModelsScreenIsSentBeforeTheOptionsHaveIt() {
        Rig r;
        r.signIn();
        const QString key = r.chat.openNewChat({"01PROJ", "diario", true});
        r.picker->useModel(key, "machine-m1", "bonsai-2-9b");
        r.say("oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        const QVariantMap model = r.last("sendRequest").value("model").toMap();
        QCOMPARE(model.value("provider").toString(), QString("machine-m1"));
        QCOMPARE(model.value("model").toString(), QString("bonsai-2-9b"));
    }

    void theOptionsAreReadAgainWhenWhatTheServerOffersChanges() {
        Rig r;
        r.picker->reload(); // nothing was read yet: there is nothing to read again
        QCOMPARE(r.api.callCount("modelOptions"), 0);
        r.signIn();
        const int read = r.api.callCount("modelOptions");
        r.api.setModelOptions(optionsWithComputer());
        r.picker->reload();
        r.picker->show();
        QTRY_VERIFY(r.tabs().contains("machine-m1"));
        QVERIFY(r.api.callCount("modelOptions") > read);

        // Asked while a reading is on its way, one more follows it.
        const int before = r.api.callCount("modelOptions");
        r.picker->read();
        r.picker->reload();
        QTRY_COMPARE(r.api.callCount("modelOptions"), before + 2);
    }

    // Nothing else is connected and the computer is not in the list: the message still asks for its model, never for the default.
    void withNoListAtAllAModelOfAComputerStillGoesAsAsked() {
        Rig asked(false);
        asked.signIn();
        const QString key = asked.chat.openNewChat({"01PROJ", "diario", true});
        asked.picker->useModel(key, "machine-m1", "bonsai-2-9b");
        asked.say("oi");
        QTRY_COMPARE(asked.api.callCount("sendRequest"), 1);
        QCOMPARE(asked.last("sendRequest").value("model").toMap().value("provider").toString(), QString("machine-m1"));

        Rig r(false);
        r.api.setModelOptions(optionsWithComputer());
        r.signIn();
        r.picker->show();
        r.picker->showBlock("machine-m1");
        r.picker->pickModel("prism-ml/bonsai-2-9b");
        r.picker->close();
        r.api.failNext("modelOptions", {ApiError::NotFound, 404, 0, {}}, -1); // the server offers nothing now
        r.picker->reload();
        QTRY_COMPARE(r.picker->status(), QString("off"));
        r.say("oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("provider").toString(), QString("machine-m1"));
    }

    void aModelPickedOnAComputerThatWentOffStaysChosen() {
        Rig r(false);
        r.api.setModelOptions(optionsWithComputer());
        r.signIn();
        r.picker->show();
        r.picker->showBlock("machine-m1");
        r.picker->pickModel("prism-ml/bonsai-2-9b");
        r.picker->close();
        r.api.setModelOptions(options()); // the computer is off
        const int read = r.api.callCount("modelOptions");
        r.picker->reload();
        QTRY_VERIFY(r.api.callCount("modelOptions") > read);
        QTRY_COMPARE(r.picker->current().value("name").toString(), QString("bonsai-2-9b"));
        QCOMPARE(r.picker->current().value("note").toString(), QString("Computer"));
        r.say("oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("provider").toString(), QString("machine-m1"));
    }

    // The old plain chat of this computer stays as it was: read, never continued.
    void aConversationOfTheOldModelOfThisComputerIsOnlyRead() {
        RequestDto local = conversation("01LOCAL", "local");
        local.localProgram = "local-model";
        local.localModel = "Bonsai 2 9B";
        Rig r;
        r.api.setRequests({local});
        r.signIn();
        r.workspace.openConversation("01LOCAL", "x");
        QTRY_VERIFY(r.chat.elsewhere());
        QCOMPARE(r.chosenModel(), QString("Bonsai 2 9B"));
        QCOMPARE(r.chat.activeProgram(), QString("local-model"));
        r.say("continue");
        QTest::qWait(30);
        QCOMPARE(r.api.callCount("sendRequest"), 0);
        QCOMPARE(r.chat.draft(), QString("continue"));
    }

    // ---- The choice of each conversation ----

    void anOpenedConversationShowsItsOwnModelAndANewOneTheDefault() {
        Rig r;
        r.api.setRequests({conversation("01M", "model", {"anthropic", "claude-opus", "high"})});
        r.signIn();
        r.workspace.openConversation("01M", "x");
        QTRY_COMPARE(r.chosenModel(), QString("Claude Opus"));
        QCOMPARE(r.chat.route(), QString("model"));
        r.say("de novo");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("provider").toString(), QString("anthropic"));
        QCOMPARE(r.last("sendRequest").value("sessionId").toString(), QString("01M"));
        r.workspace.requestNewTab();
        QCOMPARE(r.chosenModel(), QString("GPT X"));
        r.chat.previousTab();
        QCOMPARE(r.chosenModel(), QString("Claude Opus"));
    }

    void aModelAskedForATabDoesNotChangeTheOthers() {
        Rig r;
        r.signIn();
        r.picker->show();
        r.picker->showBlock("openai");
        r.picker->pickModel("openai/gpt-y");
        QCOMPARE(r.chosenModel(), QString("GPT Y"));
        r.workspace.requestNewTab();
        QVERIFY(!r.picker->isOpen());
        QCOMPARE(r.chosenModel(), QString("GPT X"));
    }

    void whoComesNextFindsNothingOfThePersonBefore() {
        Rig r;
        r.signIn();
        r.picker->show();
        r.picker->showBlock("openai");
        r.picker->pickModel("openai/gpt-y");
        r.session.logout();
        QTRY_COMPARE(r.session.state(), QString("signedOut"));
        QCOMPARE(r.picker->status(), QString("idle"));
        QVERIFY(!r.picker->isOpen());
        QVERIFY(r.picker->current().isEmpty());
    }

    // ---- The sheet ----

    void theTabsTheSearchAndTheFavorites() {
        Rig r;
        r.signIn();
        r.picker->show();
        QCOMPARE(r.tabs(), QStringList({"favorites", "claude_code", "anthropic", "openai"}));
        QCOMPARE(r.picker->block(), QString("openai")); // where the chosen one is
        QVERIFY(r.row("modelId", "openai/gpt-x").value("chosen").toBool());
        r.picker->toggleFavorite("openai/gpt-y");
        r.picker->showBlock("favorites");
        QVERIFY(!r.row("modelId", "openai/gpt-y").isEmpty());
        QCOMPARE(r.settings.value("modelFavorites").toStringList(), QStringList({"openai/gpt-y"}));

        // The search is of the tab in front, and goes with the person to another one.
        QCOMPARE(r.picker->total(), 1);
        r.picker->setQuery("opus");
        QCOMPARE(r.picker->found(), 0);
        r.picker->pickFirst(); // nothing to pick
        QCOMPARE(r.chosenModel(), QString("GPT X"));
        r.picker->showBlock("claude_code");
        QCOMPARE(r.picker->query(), QString("opus"));
        QCOMPARE(r.picker->found(), 1);
        QSignalSpy revealed(r.picker, &ModelPicker::revealRequested);
        r.picker->pickFirst();
        QCOMPARE(r.chosenModel(), QString("Claude Opus"));
        QCOMPARE(r.picker->query(), QString());
        QCOMPARE(r.picker->block(), QString("claude_code"));
        QCOMPARE(revealed.size(), 1);
        QCOMPARE(revealed.first().first().toString(), QString("claude_code|anthropic/claude-opus"));
        // Its two connections show where the row is the model, not the provider's.
        QVERIFY(r.row("modelId", "anthropic/claude-opus").value("connections").toList().isEmpty());
        r.picker->toggleFavorite("anthropic/claude-opus");
        r.picker->showBlock("favorites");
        QCOMPARE(r.row("modelId", "anthropic/claude-opus").value("connections").toList().size(), 2);
        r.picker->pickConnection("anthropic");
        QCOMPARE(r.picker->current().value("note").toString(), QString("Anthropic"));
        r.picker->setQuery("nothing like it");
        QCOMPARE(r.picker->rows().size(), 1);
        QCOMPARE(r.picker->rows().first().toMap().value("type").toString(), QString("text"));
    }

    void aResultPickedInTheTabOfAProviderIsReachedThroughIt() {
        Rig r;
        r.signIn();
        r.picker->show();
        r.picker->showBlock("anthropic");
        r.picker->setQuery("opus");
        r.picker->pickFirst();
        r.picker->close();
        r.say("/modelo oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("provider").toString(), QString("anthropic"));
    }

    void inTheTabOfAProviderTheModelIsReachedThroughIt() {
        Rig r;
        r.signIn();
        r.picker->show();
        r.picker->showBlock("anthropic");
        r.picker->pickModel("anthropic/claude-opus");
        r.picker->close();
        r.say("/modelo oi");
        QTRY_COMPARE(r.api.callCount("sendRequest"), 1);
        QCOMPARE(r.last("sendRequest").value("model").toMap().value("provider").toString(), QString("anthropic"));
    }

    void openedBeforeTheModelsAreReadItGoesToTheChosenOneWhenTheyCome() {
        Rig r;
        r.api.failNext("modelOptions", {ApiError::Network, 0, 0, {}});
        r.signIn();
        QCOMPARE(r.picker->status(), QString("error"));
        r.api.holdReplies(true);
        r.picker->read();
        r.picker->show();
        QVERIFY(r.picker->isOpen());
        QCOMPARE(r.picker->status(), QString("loading"));
        r.api.holdReplies(false);
        QTRY_COMPARE(r.picker->status(), QString("ready"));
        QCOMPARE(r.picker->block(), QString("openai"));
    }

    void theModelOfTheRouterAndOfAnAgentIsSavedAtOnceAndComesBackWhenItIsNot() {
        Rig r;
        PersonAgents agents;
        agents.privateProviders = {"openai"};
        agents.agents = {{"a1", "receiver", {}, "Nutrição", "apple", "Fala de comida", {}}, {"h1", "helper", {}, "Pesquisa", "search", "Procura", {}}};
        r.api.setPersonAgents(agents);
        r.signIn();
        r.picker->show();
        QTRY_COMPARE(r.picker->menuStatus(), QString("ready"));
        QCOMPARE(r.picker->menu().size(), 4);
        r.picker->selectTarget("a1");
        QCOMPARE(r.picker->target().value("name").toString(), QString("Nutrição"));
        QVERIFY(r.tabs().contains("claude_code"));
        r.picker->selectTarget("h1");
        QVERIFY(!r.tabs().contains("claude_code")); // the one that helps does not run on the subscription
        r.picker->selectTarget("a1");
        QVERIFY(r.row("type", "follow").value("chosen").toBool());
        r.picker->showBlock("openai");
        r.picker->pickModel("openai/gpt-y");
        QTRY_COMPARE(r.api.personAgentsNow().agents.first().model.model, QString("gpt-y"));
        QCOMPARE(r.chosenModel(), QString("GPT X")); // the conversation's did not change
        r.picker->follow();
        QTRY_VERIFY(!r.api.personAgentsNow().agents.first().model.isValid());

        r.picker->selectTarget("router");
        QCOMPARE(r.tabs(), QStringList({"favorites", "openai"})); // only the private ones
        r.api.failNext("setRouterModel", {ApiError::Unavailable, 500, 0, {}});
        r.picker->showBlock("openai");
        r.picker->pickModel("openai/gpt-x");
        QVERIFY(r.row("modelId", "openai/gpt-x").value("chosen").toBool());
        QTRY_VERIFY(r.picker->unsaved());
        QVERIFY(!r.row("modelId", "openai/gpt-x").value("chosen").toBool());
    }
};

QTEST_MAIN(ModelPickerTests)
#include "modelpicker_tests.moc"

#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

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

} // namespace

// The choice of the model in the real window: it opens from the composer, and everything the web's sheet does is a click or a key here.
class ModelSheetUiTests : public QObject {
    Q_OBJECT

    static bool open(Harness &h) {
        h.api.setModelOptions(ModelOptions::fromJson(QJsonDocument::fromJson(kOptions).object()));
        MachineList list;
        list.machines = {{"m1", "notebook", true, {{"bonsai", "Bonsai 2 9B", "prism-ml", 2'600'000'000, "good", "ready", -1}}}};
        h.api.setMachines(list);
        PersonAgents agents;
        agents.privateProviders = {"openai"};
        agents.agents = {{"a1", "receiver", {}, "Nutrição", "apple", "Fala de comida", {}}};
        h.api.setPersonAgents(agents);
        return h.load() && h.signIn() && QTest::qWaitFor([&h] { return h.chat.picker()->status() == "ready"; });
    }
    static bool sheet(Harness &h) {
        h.click(h.find("composerModel"));
        return QTest::qWaitFor([&h] { return h.shown("modelSheetCard") && h.shown("modelRow_openai/gpt-x"); });
    }
    static QString text(Harness &h, const QString &name) { return h.find(name) ? h.find(name)->property("text").toString() : QString("(none)"); }

private slots:
    void theChipOpensTheSheetOnTheModelInUse() {
        Harness h;
        QVERIFY(open(h));
        QCOMPARE(text(h, "composerModelLabel"), QString("GPT X"));
        QVERIFY(!h.find("modelSheet"));
        QVERIFY(sheet(h));
        QCOMPARE(text(h, "modelSheetSubtitle"), QString("GPT X"));
        QVERIFY(h.shown("modelChosen_openai|openai/gpt-x"));
        for (const char *tab : {"favorites", "computer", "claude_code", "anthropic", "openai"})
            QVERIFY2(h.shown(QString("modelTab_") + tab), tab);
        h.click(h.find("modelRow_openai/gpt-y"));
        QTRY_COMPARE(text(h, "composerModelLabel"), QString("GPT Y"));
        QVERIFY(h.shown("modelSheetCard")); // the effort comes next, as on the web
        h.click(h.find("modelSheetClose"));
        QTRY_VERIFY(!h.find("modelSheet"));
        QTRY_VERIFY(h.find("composerInput")->hasActiveFocus());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theCommandOpensItAndEscClosesOneThingAtATime() {
        Harness h;
        QVERIFY(open(h));
        h.click(h.find("composerInput"));
        h.type("/model");
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("modelSheetCard"));
        QCOMPARE(h.chat.draft(), QString());
        QCOMPARE(h.api.callCount("sendRequest"), 0);
        h.click(h.find("modelTarget"));
        QTRY_VERIFY(h.shown("modelAgentMenu"));
        h.key(Qt::Key_Escape);
        QTRY_VERIFY(!h.shown("modelAgentMenu"));
        h.click(h.find("modelSearch"));
        h.type("gpt");
        QTRY_COMPARE(h.chat.picker()->found(), 2);
        h.key(Qt::Key_Escape);
        QCOMPARE(h.chat.picker()->query(), QString());
        QVERIFY(h.shown("modelSheetCard"));
        h.key(Qt::Key_Escape); // out of the field
        QVERIFY(h.shown("modelSheetCard"));
        h.key(Qt::Key_Escape);
        QTRY_VERIFY(!h.find("modelSheet"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void enterInTheSearchPicksTheFirstAndTheListShowsIt() {
        Harness h;
        QVERIFY(open(h));
        QVERIFY(sheet(h));
        h.click(h.find("modelSearch"));
        h.type("opus");
        QTRY_VERIFY(h.shown("modelRow_none")); // not in the tab of OpenAI
        h.click(h.find("modelTab_claude_code"));
        QTRY_VERIFY(h.shown("modelRow_anthropic/claude-opus"));
        QCOMPARE(text(h, "modelSearch"), QString("opus"));
        h.key(Qt::Key_Return);
        QTRY_COMPARE(text(h, "composerModelLabel"), QString("Claude Opus"));
        QCOMPARE(text(h, "modelSearch"), QString());
        QTRY_VERIFY(h.shown("modelChosen_claude_code|anthropic/claude-opus"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theConnectionTheEffortTheSwitchesAndTheStar() {
        Harness h;
        QVERIFY(open(h));
        QVERIFY(sheet(h));
        h.click(h.find("modelLevel_high"));
        QTRY_COMPARE(text(h, "composerModelEffort"), h.chat.picker()->current().value("effort").toString());
        QCOMPARE(h.chat.picker()->effort().value("chosen").toString(), QString("high"));

        h.click(h.find("modelTab_claude_code"));
        QTRY_VERIFY(h.shown("modelRow_anthropic/claude-opus"));
        h.click(h.find("modelStar_anthropic/claude-opus")); // the star does not pick the row
        QCOMPARE(text(h, "composerModelLabel"), QString("GPT X"));
        h.click(h.find("modelRow_anthropic/claude-opus"));
        QTRY_VERIFY(h.shown("modelSwitch_fast"));
        h.click(h.find("modelSwitch_fast"));
        QTRY_VERIFY(h.chat.picker()->switches().last().toMap().value("on").toBool()
                    || h.chat.picker()->switches().first().toMap().value("on").toBool());

        h.click(h.find("modelTab_favorites"));
        QTRY_VERIFY(h.shown("modelConnection_anthropic"));
        h.click(h.find("modelConnection_anthropic"));
        QTRY_COMPARE(h.chat.picker()->current().value("note").toString(), QString("Anthropic"));
        QTRY_VERIFY(!h.shown("modelSwitch_fast"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theKeysMoveInTheListAndPick() {
        Harness h;
        QVERIFY(open(h));
        QVERIFY(sheet(h));
        QTRY_COMPARE(h.find("modelRows")->property("currentIndex").toInt(), h.chat.picker()->rows().size() - 2);
        h.key(Qt::Key_Down);
        h.key(Qt::Key_Return);
        QTRY_COMPARE(text(h, "composerModelLabel"), QString("GPT Y"));
        h.key(Qt::Key_Up);
        h.key(Qt::Key_Space);
        QTRY_COMPARE(text(h, "composerModelLabel"), QString("GPT X"));
        h.key(Qt::Key_Up); // the heading is not a stop
        h.key(Qt::Key_Return);
        QCOMPARE(text(h, "composerModelLabel"), QString("GPT X"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aModelOfAComputerAndTheModelOfAnAgent() {
        Harness h;
        QVERIFY(open(h));
        QVERIFY(sheet(h));
        QTRY_VERIFY(h.shown("modelTab_computer"));
        h.click(h.find("modelTab_computer"));
        QTRY_VERIFY(h.shown("modelRow_m1bonsai"));
        h.click(h.find("modelRow_m1bonsai"));
        QTRY_COMPARE(text(h, "composerModelLabel"), QString("Bonsai 2 9B"));

        h.click(h.find("modelTarget"));
        QTRY_VERIFY(h.shown("modelTarget_a1"));
        h.click(h.find("modelTarget_a1"));
        QTRY_VERIFY(!h.shown("modelAgentMenu"));
        QTRY_COMPARE(text(h, "modelSheetTitle"), QString("Model of Nutrição"));
        // The models of a computer are only read here: they answer the conversation.
        h.click(h.find("modelTab_computer"));
        QTRY_VERIFY(h.shown("modelRow_m1bonsai"));
        h.click(h.find("modelRow_m1bonsai"));
        QTest::qWait(50);
        QCOMPARE(h.api.callCount("setAgentModel"), 0);
        h.click(h.find("modelTab_openai"));
        QTRY_VERIFY(h.shown("modelRow_openai/gpt-y"));
        h.api.failNext("setAgentModel", {ApiError::Unavailable, 500, 0, {}});
        h.click(h.find("modelRow_openai/gpt-y"));
        QTRY_VERIFY(h.shown("modelSheetError"));
        h.click(h.find("modelRow_openai/gpt-y"));
        QTRY_VERIFY(!h.shown("modelSheetError"));
        QTRY_COMPARE(h.api.personAgentsNow().agents.first().model.model, QString("gpt-y"));
        QCOMPARE(text(h, "composerModelLabel"), QString("Bonsai 2 9B"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void withoutAListItSaysWhyAndTriesAgain() {
        Harness h;
        h.api.setModelOptions(ModelOptions::fromJson(QJsonDocument::fromJson(kOptions).object()));
        h.api.failNext("modelOptions", {ApiError::Network, 0, 0, {}}, -1);
        QVERIFY(h.load() && h.signIn());
        QTRY_COMPARE(h.chat.picker()->status(), QString("error"));
        h.click(h.find("composerModel"));
        QTRY_VERIFY(h.shown("modelSheetRetry"));
        QCOMPARE(text(h, "modelSheetStatus"), h.chat.picker()->statusText());
        QVERIFY(!h.chat.picker()->statusText().isEmpty());
        QVERIFY(!h.shown("modelRows"));
        h.api.failNext("modelOptions", {}, 0); // from here on it answers
        h.click(h.find("modelSheetRetry"));
        QTRY_VERIFY(h.shown("modelRow_openai/gpt-x"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aSensitiveMessageAsksBeforeItGoesAndACommandLeavesANotice() {
        Harness h;
        QVERIFY(open(h));
        h.click(h.find("composerInput"));
        h.type("/claude");
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("composerNotice"));
        h.api.failNext("sendRequest", {ApiError::Invalid, 422, 0, "Parece ter um CPF.", "sensitive_data"});
        h.type("meu cpf");
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("composerSendAnyway"));
        h.click(h.find("composerSendAnyway"));
        QTRY_COMPARE(h.api.callCount("sendRequest"), 2);
        QTRY_COMPARE(h.chat.activeTurns().size(), 1);
        QVERIFY(!h.shown("composerSendAnyway"));
        QVERIFY_NO_QML_WARNINGS(h);
    }
};

QTEST_MAIN(ModelSheetUiTests)
#include "modelsheet_ui_tests.moc"

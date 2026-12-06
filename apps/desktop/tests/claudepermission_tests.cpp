#include <QJsonArray>
#include <QJsonDocument>
#include <QSignalSpy>
#include <QtTest>

#include "claudestream.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271"; // tests/fixtures/claude/transcripts/tool_trace_session
const QString kCwd = "/home/user/project";

// The Chat on a Claude data folder with one saved session and a fake `claude`.
struct Fixture {
    Harness h;
    explicit Fixture(const QString &stream = {}) {
        if (!stream.isEmpty())
            h.claudeCode.setAnswer(stream);
        h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
        QVERIFY(QTest::qWaitFor([this] { return h.claudeSessions.loaded(); }, 5000));
        h.workspace.openClaudeSession(kSession);
        QTRY_VERIFY(!h.chat.activeLoading());
    }
    void say(const QString &text) {
        h.chat.setDraft(text);
        h.chat.send();
    }
    FakeClaudeProcess *process() { return h.claudeCode.last(); }
    QVariantList pending() { return h.chat.activeClaude().value("pending").toList(); }
    QVariantMap firstPending() { return pending().isEmpty() ? QVariantMap() : pending().first().toMap(); }
    // The cards of the turn in front (the last one), answered or not.
    QVariantList cards() { return h.chat.activeTurns().last().toMap().value("cards").toList(); }
    QJsonObject body(const QString &requestId) { return process()->responseTo(requestId).value("response").toObject(); }
    QString waitForRequest() {
        const bool arrived = QTest::qWaitFor([this] { return !pending().isEmpty(); }, 5000);
        Q_UNUSED(arrived); // the test fails on the empty id that follows
        return firstPending().value("id").toString();
    }
    QStringList everythingSent() {
        QStringList out;
        for (const QJsonObject &line : process()->sent())
            out << QString::fromUtf8(QJsonDocument(line).toJson(QJsonDocument::Compact));
        return out;
    }
};

} // namespace

// Permissions and questions of Claude Code as cards in the Turn (ticket 274), through the Chat on
// the fake client and the recorded streams.
class ClaudePermissionTests : public QObject {
    Q_OBJECT

private slots:
    void aPermissionRequestBecomesACardWithTheToolAndWhatItWillDo() {
        Fixture f(CLAUDE_STREAM("c_write_allow"));
        f.say("Write c1.txt");
        const QString id = f.waitForRequest();
        const QVariantMap card = f.firstPending();
        QCOMPARE(card.value("kind").toString(), QString("permission"));
        QCOMPARE(card.value("state").toString(), QString("pending"));
        QCOMPARE(card.value("tool").toString(), QString("Write"));
        QCOMPARE(card.value("entry").toMap().value("summary").toString(), QString("c1.txt"));
        const QVariantList sections = card.value("entry").toMap().value("sections").toList();
        QCOMPARE(sections.size(), 1);
        QCOMPARE(sections.first().toMap().value("title").toString(), QString("diff"));
        QCOMPARE(sections.first().toMap().value("text").toString(), QString("+one"));
        QVERIFY(card.value("canAlways").toBool());
        // The card is in the Turn that asked, and the turn is still running.
        QCOMPARE(f.cards().size(), 1);
        QCOMPARE(f.cards().first().toMap().value("id").toString(), id);
        QVERIFY(f.h.chat.activeRunning());
    }

    void allowingOnceAnswersTheRequestAndTheTurnGoesOn() {
        Fixture f(CLAUDE_STREAM("c_write_allow"));
        f.say("Write c1.txt");
        const QString id = f.waitForRequest();
        f.h.chat.answerClaudeAsk(id, "once");
        const QJsonObject response = f.process()->responseTo(id);
        QCOMPARE(response.value("subtype").toString(), QString("success"));
        const QJsonObject body = response.value("response").toObject();
        QCOMPARE(body.value("behavior").toString(), QString("allow"));
        QCOMPARE(body.value("updatedInput").toObject().value("file_path").toString(), QString("/home/user/project/c1.txt"));
        QVERIFY(!body.contains("updatedPermissions"));
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QCOMPARE(f.h.chat.activeTurns().last().toMap().value("message").toString(), QString("done"));
        // The card stays in the turn, answered.
        QVERIFY(f.pending().isEmpty());
        QCOMPARE(f.cards().first().toMap().value("state").toString(), QString("allowed"));
    }

    void denyingAnswersWithAMessageAndTheModelSeesTheDenial() {
        Fixture f(CLAUDE_STREAM("d_write_deny"));
        f.say("Write d1.txt");
        const QString id = f.waitForRequest();
        f.h.chat.answerClaudeAsk(id, "deny");
        const QJsonObject body = f.body(id);
        QCOMPARE(body.value("behavior").toString(), QString("deny"));
        QVERIFY(!body.value("message").toString().isEmpty());
        QCOMPARE(body.value("interrupt").toBool(true), false);
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QVERIFY(f.h.chat.activeTurns().last().toMap().value("message").toString().contains("denied"));
        QCOMPARE(f.cards().first().toMap().value("state").toString(), QString("denied"));
    }

    void allowingAlwaysForACommandSendsOnlyTheRuleAndKeepsItInTheSession() {
        Fixture f(CLAUDE_STREAM("c2_bash_rule_suggestion"));
        f.say("run it");
        const QString id = f.waitForRequest();
        QCOMPARE(f.firstPending().value("tool").toString(), QString("Bash"));
        f.h.chat.answerClaudeAsk(id, "always");
        const QJsonObject body = f.body(id);
        QCOMPARE(body.value("behavior").toString(), QString("allow"));
        QCOMPARE(body.value("decisionClassification").toString(), QString("user_permanent"));
        const QJsonArray rules = body.value("updatedPermissions").toArray();
        QCOMPARE(rules.size(), 1);
        const QJsonObject rule = rules.first().toObject();
        QCOMPARE(rule.value("type").toString(), QString("addRules"));
        QCOMPARE(rule.value("destination").toString(), QString("session")); // the suggestion said localSettings
        QCOMPARE(rule.value("behavior").toString(), QString("allow"));
        QCOMPARE(rule.value("rules").toArray().first().toObject().value("toolName").toString(), QString("Bash"));
        QCOMPARE(rule.value("rules").toArray().first().toObject().value("ruleContent").toString(),
                 QString("touch bash1.txt && echo ok"));
        // Neither the mode of the whole session, nor a file in the project, nor more folders.
        const QString everything = f.everythingSent().join('\n');
        QVERIFY(!everything.contains("setMode"));
        QVERIFY(!everything.contains("localSettings"));
        QVERIFY(!everything.contains("addDirectories"));
        QCOMPARE(f.cards().first().toMap().value("state").toString(), QString("allowedAlways"));
    }

    void theCardSaysWhatAllowAlwaysReallyAllows() {
        // Write only suggests a mode, so "always" is a rule for every use of the tool.
        Fixture write(CLAUDE_STREAM("c_write_allow"));
        write.say("Write c1.txt");
        write.waitForRequest();
        QCOMPARE(write.firstPending().value("alwaysScope").toString(), QString("tool"));
        // A command carries its own rule: only that command.
        Fixture bash(CLAUDE_STREAM("c2_bash_rule_suggestion"));
        bash.say("run it");
        bash.waitForRequest();
        QCOMPARE(bash.firstPending().value("alwaysScope").toString(), QString("rule"));
        QCOMPARE(bash.firstPending().value("alwaysRule").toString(), QString("touch bash1.txt && echo ok"));
    }

    void allowingAlwaysForAToolWithoutARuleSuggestionAllowsTheToolForTheSessionNotTheMode() {
        // A Write only suggests switching the whole session to accept-edits.
        Fixture f(CLAUDE_STREAM("c_write_allow"));
        f.say("Write c1.txt");
        const QString id = f.waitForRequest();
        f.h.chat.answerClaudeAsk(id, "always");
        const QJsonArray rules = f.body(id).value("updatedPermissions").toArray();
        QCOMPARE(rules.size(), 1);
        const QJsonObject rule = rules.first().toObject();
        QCOMPARE(rule.value("type").toString(), QString("addRules"));
        QCOMPARE(rule.value("destination").toString(), QString("session"));
        QCOMPARE(rule.value("rules").toArray().first().toObject().value("toolName").toString(), QString("Write"));
        QVERIFY(!rule.value("rules").toArray().first().toObject().contains("ruleContent"));
        QVERIFY(!f.everythingSent().join('\n').contains("setMode"));
    }

    void aChoiceQuestionBecomesButtonsAndTheChoiceGoesBackUnderTheExactQuestion() {
        Fixture f(CLAUDE_STREAM("j_ask_user_question"));
        f.say("ask me a color");
        const QString id = f.waitForRequest();
        const QVariantMap card = f.firstPending();
        QCOMPARE(card.value("kind").toString(), QString("question"));
        QVERIFY(!card.value("canAlways").toBool());
        const QVariantList questions = card.value("questions").toList();
        QCOMPARE(questions.size(), 1);
        const QVariantMap question = questions.first().toMap();
        QCOMPARE(question.value("question").toString(), QString("Which color do you prefer?"));
        QCOMPARE(question.value("header").toString(), QString("Color"));
        QCOMPARE(question.value("options").toList().size(), 2);
        QCOMPARE(question.value("options").toList().at(1).toMap().value("label").toString(), QString("Blue"));
        f.h.chat.chooseClaudeOption(id, 0, "Blue"); // the only single choice question: answered at once
        const QJsonObject body = f.body(id);
        QCOMPARE(body.value("behavior").toString(), QString("allow"));
        const QJsonObject input = body.value("updatedInput").toObject();
        QCOMPARE(input.value("answers").toObject().value("Which color do you prefer?").toString(), QString("Blue"));
        QCOMPARE(input.value("questions").toArray().size(), 1); // the questions come back unchanged
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QVERIFY(f.h.chat.activeTurns().last().toMap().value("message").toString().contains("Blue"));
        QCOMPARE(f.cards().first().toMap().value("state").toString(), QString("answered"));
    }

    void severalQuestionsAndMultipleChoiceWaitForTheSubmit() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        const QJsonObject q1{{"question", "Which colors?"}, {"header", "Colors"}, {"multiSelect", true},
                             {"options", QJsonArray{QJsonObject{{"label", "Red"}}, QJsonObject{{"label", "Blue"}}, QJsonObject{{"label", "Green"}}}}};
        const QJsonObject q2{{"question", "Which size?"}, {"header", "Size"}, {"multiSelect", false},
                             {"options", QJsonArray{QJsonObject{{"label", "S"}}, QJsonObject{{"label", "L"}}}}};
        const QString id = f.process()->askHost({{"subtype", "can_use_tool"},
                                                 {"tool_name", "AskUserQuestion"},
                                                 {"input", QJsonObject{{"questions", QJsonArray{q1, q2}}}},
                                                 {"tool_use_id", "toolu_q"},
                                                 {"requires_user_interaction", true}});
        QTRY_COMPARE(f.pending().size(), 1);
        f.h.chat.chooseClaudeOption(id, 0, "Red");
        f.h.chat.chooseClaudeOption(id, 0, "Green");
        f.h.chat.chooseClaudeOption(id, 1, "S");
        f.h.chat.chooseClaudeOption(id, 1, "L"); // a single choice question keeps the last one
        QVERIFY(f.process()->responseTo(id).isEmpty());
        QCOMPARE(f.firstPending().value("questions").toList().at(0).toMap().value("selected").toStringList(),
                 QStringList({"Red", "Green"}));
        f.h.chat.chooseClaudeOption(id, 0, "Red"); // again: unselected
        f.h.chat.chooseClaudeOption(id, 0, "Blue");
        f.h.chat.submitClaudeQuestion(id);
        const QJsonObject answers = f.body(id).value("updatedInput").toObject().value("answers").toObject();
        QCOMPARE(answers.value("Which colors?").toString(), QString("Green,Blue"));
        QCOMPARE(answers.value("Which size?").toString(), QString("L"));
    }

    void aQuestionCannotBeSubmittedUntilEveryQuestionHasAnAnswer() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        const QJsonObject q{{"question", "Which colors?"}, {"header", "Colors"}, {"multiSelect", true},
                            {"options", QJsonArray{QJsonObject{{"label", "Red"}}}}};
        const QString id = f.process()->askHost({{"subtype", "can_use_tool"},
                                                 {"tool_name", "AskUserQuestion"},
                                                 {"input", QJsonObject{{"questions", QJsonArray{q}}}},
                                                 {"requires_user_interaction", true}});
        QTRY_COMPARE(f.pending().size(), 1);
        QVERIFY(!f.firstPending().value("submittable").toBool());
        f.h.chat.submitClaudeQuestion(id);
        QVERIFY(f.process()->responseTo(id).isEmpty());
        f.h.chat.chooseClaudeOption(id, 0, "Red");
        QVERIFY(f.firstPending().value("submittable").toBool());
        // Dismissing it denies the tool call.
        f.h.chat.answerClaudeAsk(id, "deny");
        QCOMPARE(f.body(id).value("behavior").toString(), QString("deny"));
    }

    void aSingleChoiceQuestionTakesAFreeTextAnswerAtOnceUnderTheExactQuestion() {
        Fixture f(CLAUDE_STREAM("j_ask_user_question"));
        f.say("ask me a color");
        const QString id = f.waitForRequest();
        QVERIFY(f.firstPending().value("questions").toList().first().toMap().value("allowsOther").toBool());
        f.h.chat.setClaudeOther(id, 0, "  Teal  ");
        const QJsonObject input = f.body(id).value("updatedInput").toObject();
        QCOMPARE(input.value("answers").toObject().value("Which color do you prefer?").toString(), QString("Teal"));
        QCOMPARE(input.value("questions").toArray().size(), 1);
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QCOMPARE(f.cards().first().toMap().value("answers").toMap().value("Which color do you prefer?").toString(), QString("Teal"));
    }

    void aFreeTextAnswerJoinsTheOptionsOfAMultipleChoiceAndReplacesThePickOfASingleChoice() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        const QJsonObject q1{{"question", "Which colors?"}, {"header", "Colors"}, {"multiSelect", true},
                             {"options", QJsonArray{QJsonObject{{"label", "Red"}}, QJsonObject{{"label", "Blue"}}}}};
        const QJsonObject q2{{"question", "Which size?"}, {"header", "Size"}, {"multiSelect", false},
                             {"options", QJsonArray{QJsonObject{{"label", "S"}}, QJsonObject{{"label", "L"}}}}};
        const QString id = f.process()->askHost({{"subtype", "can_use_tool"},
                                                 {"tool_name", "AskUserQuestion"},
                                                 {"input", QJsonObject{{"questions", QJsonArray{q1, q2}}}},
                                                 {"requires_user_interaction", true}});
        QTRY_COMPARE(f.pending().size(), 1);
        // Free text alone is an answer for the question that has it.
        f.h.chat.setClaudeOther(id, 0, "Teal");
        QVERIFY(!f.firstPending().value("submittable").toBool()); // the second question has none yet
        f.h.chat.chooseClaudeOption(id, 0, "Red");
        f.h.chat.chooseClaudeOption(id, 1, "S");
        QVERIFY(f.firstPending().value("submittable").toBool());
        // A single choice has one answer: the text takes the place of the pick, and a pick of the text.
        f.h.chat.setClaudeOther(id, 1, "XXL");
        QVERIFY(f.firstPending().value("questions").toList().at(1).toMap().value("selected").toStringList().isEmpty());
        QCOMPARE(f.firstPending().value("questions").toList().at(1).toMap().value("other").toString(), QString("XXL"));
        f.h.chat.chooseClaudeOption(id, 1, "L");
        QCOMPARE(f.firstPending().value("questions").toList().at(1).toMap().value("other").toString(), QString());
        f.h.chat.setClaudeOther(id, 1, "XXL");
        f.h.chat.submitClaudeQuestion(id);
        const QJsonObject answers = f.body(id).value("updatedInput").toObject().value("answers").toObject();
        QCOMPARE(answers.value("Which colors?").toString(), QString("Red,Teal"));
        QCOMPARE(answers.value("Which size?").toString(), QString("XXL"));
    }

    void anEmptyFreeTextTakesTheTextBackAndAnswersNothing() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        const QJsonObject q{{"question", "Which colors?"}, {"header", "Colors"}, {"multiSelect", true},
                            {"options", QJsonArray{QJsonObject{{"label", "Red"}}}}};
        const QString id = f.process()->askHost({{"subtype", "can_use_tool"},
                                                 {"tool_name", "AskUserQuestion"},
                                                 {"input", QJsonObject{{"questions", QJsonArray{q}}}},
                                                 {"requires_user_interaction", true}});
        QTRY_COMPARE(f.pending().size(), 1);
        f.h.chat.setClaudeOther(id, 0, "Teal");
        QVERIFY(f.firstPending().value("submittable").toBool());
        f.h.chat.setClaudeOther(id, 0, "   ");
        QVERIFY(!f.firstPending().value("submittable").toBool());
        f.h.chat.submitClaudeQuestion(id);
        QVERIFY(f.process()->responseTo(id).isEmpty());
    }

    void thePlanOfPlanModeIsACardApprovedToLeavePlanMode() {
        Fixture f(CLAUDE_STREAM("r_plan_mode"));
        f.say("make a plan");
        const QString id = f.waitForRequest();
        const QVariantMap card = f.firstPending();
        QCOMPARE(card.value("kind").toString(), QString("plan"));
        QVERIFY(card.value("plan").toString().startsWith("# Plan: create plan-target.txt"));
        QVERIFY(!card.value("canAlways").toBool());
        f.h.chat.answerClaudeAsk(id, "once"); // approve
        const QJsonObject body = f.body(id);
        QCOMPARE(body.value("behavior").toString(), QString("allow"));
        QVERIFY(body.value("updatedInput").toObject().value("plan").toString().contains("plan-target.txt"));
        // The CLI leaves plan mode (status default) and the turn asks for the write that follows it.
        QTRY_COMPARE(f.firstPending().value("tool").toString(), QString("Write"));
        QCOMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("default"));
        QCOMPARE(f.cards().size(), 2);
        QCOMPARE(f.cards().first().toMap().value("state").toString(), QString("allowed"));
    }

    void keepingPlanningDeniesTheExitSoThePlanCanBeRevised() {
        Fixture f(CLAUDE_STREAM("r_plan_mode"));
        f.say("make a plan");
        const QString id = f.waitForRequest();
        f.h.chat.answerClaudeAsk(id, "deny");
        const QJsonObject body = f.body(id);
        QCOMPARE(body.value("behavior").toString(), QString("deny"));
        QVERIFY(body.value("message").toString().contains("plan", Qt::CaseInsensitive));
    }

    void interruptingWithdrawsThePendingCard() {
        Fixture f(CLAUDE_STREAM("e2_interrupt_during_permission"));
        f.say("Write e2.txt");
        f.waitForRequest();
        f.h.chat.interruptActive();
        QTRY_VERIFY(f.pending().isEmpty());
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QCOMPARE(f.cards().first().toMap().value("state").toString(), QString("cancelled"));
        QVERIFY(f.process()->responseTo(f.cards().first().toMap().value("id").toString()).isEmpty()); // nothing to answer
    }

    void aProcessThatEndsWithACardOpenLeavesItCancelled() {
        Fixture f(CLAUDE_STREAM("c_write_allow"));
        f.say("Write c1.txt");
        const QString id = f.waitForRequest();
        f.process()->finish(1, "crashed");
        QTRY_VERIFY(f.pending().isEmpty());
        QCOMPARE(f.cards().first().toMap().value("state").toString(), QString("cancelled"));
        // A late click on it does nothing.
        f.h.chat.answerClaudeAsk(id, "once");
        QVERIFY(f.process()->responseTo(id).isEmpty());
    }

    void aRequestOfAnotherKindIsRefusedSoTheTurnNeverWaitsForIt() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        const QString id = f.process()->askHost({{"subtype", "elicitation"}, {"message", "?"}});
        QTRY_VERIFY(!f.process()->responseTo(id).isEmpty());
        QCOMPARE(f.process()->responseTo(id).value("subtype").toString(), QString("error"));
        QVERIFY(f.pending().isEmpty());
    }

    void aToolThatMustNotBeAllowedForeverHasNoAlwaysAnswer() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        const QString id = f.process()->askHost({{"subtype", "can_use_tool"},
                                                 {"tool_name", "Bash"},
                                                 {"input", QJsonObject{{"command", "rm -rf build"}}},
                                                 {"suppress_always_allow_rule", true}});
        QTRY_COMPARE(f.pending().size(), 1);
        QVERIFY(!f.firstPending().value("canAlways").toBool());
        f.h.chat.answerClaudeAsk(id, "always"); // not offered: answered as allow once
        QVERIFY(!f.body(id).contains("updatedPermissions"));
    }

    // ---- The mode of the session ----

    void theModeChosenBeforeTheFirstMessageStartsTheProcessInThatMode() {
        Fixture f;
        QCOMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("default"));
        f.h.chat.setClaudePermissionMode("plan");
        QCOMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("plan"));
        f.say("hello");
        QTRY_VERIFY(f.process());
        QCOMPARE(f.process()->options().permissionMode, QString("plan"));
    }

    void withoutAChoiceTheProcessStillStartsInTheDefaultModeNotInWhatTheUsersSettingsSay() {
        // A user's `bypassPermissions` default must never run a Candeia session unasked.
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        QCOMPARE(f.process()->options().permissionMode, QString("default"));
    }

    void changingTheModeOfARunningSessionAsksTheProcessAndTheChipFollows() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        f.h.chat.setClaudePermissionMode("acceptEdits");
        const QList<QJsonObject> requests = f.process()->requests("set_permission_mode");
        QCOMPARE(requests.size(), 1);
        QCOMPARE(requests.first().value("mode").toString(), QString("acceptEdits"));
        QCOMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("acceptEdits"));
    }

    void aModeTheProcessRefusesGoesBackToTheOneBefore() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        f.process()->setControlError("set_permission_mode", "invalid_mode", "no");
        f.h.chat.setClaudePermissionMode("plan");
        QTRY_COMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("default"));
    }

    void theModeIsNotOfferedThatSkipsEveryPermission() {
        Fixture f;
        f.h.chat.setClaudePermissionMode("bypassPermissions");
        f.h.chat.setClaudePermissionMode("dontAsk");
        QCOMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("default"));
        f.say("hello");
        QTRY_VERIFY(f.process());
        QCOMPARE(f.process()->options().permissionMode, QString("default"));
    }

    void aSessionTheCliRunsInBypassIsWarnedAboutAndCanBeSwitchedToDefault() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        QVERIFY(!f.h.chat.activeClaude().value("bypass").toBool());
        f.process()->emitLine({{"type", "system"}, {"subtype", "status"}, {"status", QJsonValue::Null}, {"permissionMode", "bypassPermissions"}});
        QTRY_VERIFY(f.h.chat.activeClaude().value("bypass").toBool());
        // The chip does not offer bypass, but the way out is the default mode.
        f.h.chat.setClaudePermissionMode("default");
        QCOMPARE(f.process()->requests("set_permission_mode").last().value("mode").toString(), QString("default"));
        QTRY_VERIFY(!f.h.chat.activeClaude().value("bypass").toBool()); // when the CLI has accepted it
        QCOMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("default"));
    }

    void theBypassWarningStaysUntilTheCliAcceptsLeavingBypass() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        f.process()->emitLine({{"type", "system"}, {"subtype", "status"}, {"status", QJsonValue::Null}, {"permissionMode", "bypassPermissions"}});
        QTRY_VERIFY(f.h.chat.activeClaude().value("bypass").toBool());
        f.process()->setAnswerControl(false);
        f.h.chat.setClaudePermissionMode("default");
        QCOMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("default")); // the chip
        QVERIFY(f.h.chat.activeClaude().value("bypass").toBool());                                // the CLI still runs in bypass
        QString id;
        for (const QJsonObject &object : f.process()->sent())
            if (object.value("request").toObject().value("subtype").toString() == "set_permission_mode")
                id = object.value("request_id").toString();
        QVERIFY(!id.isEmpty());
        f.process()->emitLine({{"type", "control_response"},
                               {"response", QJsonObject{{"request_id", id}, {"subtype", "success"}, {"response", QJsonObject()}}}});
        QTRY_VERIFY(!f.h.chat.activeClaude().value("bypass").toBool());
    }

    void theChipFollowsTheModeTheProcessReports() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        f.process()->emitLine({{"type", "system"}, {"subtype", "status"}, {"status", QJsonValue::Null}, {"permissionMode", "acceptEdits"}});
        QTRY_COMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("acceptEdits"));
        // A mode of the user's own settings that the chip does not offer is still shown as it is.
        f.process()->emitLine({{"type", "system"}, {"subtype", "status"}, {"status", QJsonValue::Null}, {"permissionMode", "bypassPermissions"}});
        QTRY_COMPARE(f.h.chat.activeClaude().value("permissionMode").toString(), QString("bypassPermissions"));
    }

    void aRestartKeepsTheOfferedModeTheCliSwitchedTo() {
        Fixture f;
        f.say("hello");
        QTRY_VERIFY(f.process());
        f.process()->emitLine({{"type", "system"}, {"subtype", "init"}, {"session_id", kSession}, {"permissionMode", "acceptEdits"}});
        f.process()->finish(0);
        QTRY_VERIFY(f.h.claudeCode.processes().first()->hasFinished());
        f.say("again");
        QTRY_COMPARE(f.h.claudeCode.processes().size(), 2);
        QCOMPARE(f.process()->options().permissionMode, QString("acceptEdits"));
    }

    // ---- Notifications ----

    void aTurnThatEndsWhileTheWindowIsInactiveNotifiesWithTheSessionName() {
        Fixture f(CLAUDE_STREAM("a_plain_text"));
        f.h.workspace.setWindowActive(false);
        f.say("Reply with exactly: pong");
        QTRY_VERIFY(!f.h.notifications.isEmpty());
        QCOMPARE(f.h.notifications.size(), 1);
        QCOMPARE(f.h.notifications.first().first, QString("Fix the parser test"));
        QVERIFY(!f.h.notifications.first().second.isEmpty());
    }

    void nothingIsNotifiedWhileTheWindowIsActive() {
        Fixture f(CLAUDE_STREAM("a_plain_text"));
        f.say("Reply with exactly: pong");
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QTest::qWait(50);
        QVERIFY(f.h.notifications.isEmpty());
    }

    void aPermissionRequestWhileTheWindowIsInactiveNotifiesAndNamesTheTool() {
        Fixture f(CLAUDE_STREAM("c_write_allow"));
        f.h.workspace.setWindowActive(false);
        f.say("Write c1.txt");
        f.waitForRequest();
        QCOMPARE(f.h.notifications.size(), 1);
        QVERIFY(f.h.notifications.first().second.contains("Write"));
        // The turn ending after the answer notifies once more.
        f.h.chat.answerClaudeAsk(f.firstPending().value("id").toString(), "once");
        QTRY_COMPARE(f.h.notifications.size(), 2);
    }

    void aTurnTheUserInterruptedDoesNotNotify() {
        Fixture f;
        f.h.workspace.setWindowActive(false);
        f.say("count slowly");
        QTRY_VERIFY(f.process());
        QVERIFY(f.process()->loadFixture(CLAUDE_STREAM("e_interrupt")));
        f.process()->playUntilResult();
        f.h.chat.interruptActive();
        f.process()->playThroughResult();
        QTRY_VERIFY(!f.h.chat.activeRunning());
        QTest::qWait(50);
        QVERIFY(f.h.notifications.isEmpty());
    }
};

QTEST_MAIN(ClaudePermissionTests)
#include "claudepermission_tests.moc"

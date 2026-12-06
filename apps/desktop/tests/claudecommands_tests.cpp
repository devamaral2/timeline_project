#include <QJsonArray>
#include <QSignalSpy>
#include <QtTest>

#include "claudecommands.h"
#include "claudelive.h"
#include "claudestream.h"
#include "fakeclaudecode.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kSession = "5e55a10e-0271-4271-8271-000000000271";
const QString kCwd = "/home/user/project";

QJsonArray commandsOf(const QJsonObject &announcement) {
    return announcement.value("commands").toArray();
}

QStringList names(const QVariantList &items, const QString &field = "name") {
    QStringList out;
    for (const QVariant &item : items)
        out << item.toMap().value(field).toString();
    return out;
}

QVariantMap find(const QVariantList &items, const QString &name) {
    for (const QVariant &item : items)
        if (item.toMap().value("name").toString() == name)
            return item.toMap();
    return {};
}

// A live session on a fake `claude` that announces the recorded commands and models.
struct Rig {
    FakeClaudeCode code;
    ClaudeConversation conversation;
    std::unique_ptr<ClaudeLiveSession> live;

    explicit Rig(const QString &fixture = {}, bool announce = true) {
        if (!fixture.isEmpty())
            code.setAnswer(fixture);
        if (announce)
            code.setOnStart([](FakeClaudeProcess *p) { p->setControlReply("initialize", claudeInitializeReply()); });
        ClaudeStartOptions options;
        options.cwd = kCwd;
        options.resumeId = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";
        live = std::make_unique<ClaudeLiveSession>(&code, &conversation, options);
    }
    FakeClaudeProcess *process() const { return code.last(); }
    void announced() { QTRY_VERIFY_WITH_TIMEOUT(live->announced(), 2000); }
};

QJsonObject result(const QString &session) {
    return {{"type", "result"}, {"subtype", "success"}, {"is_error", false}, {"session_id", session}, {"total_cost_usd", 0}};
}

} // namespace

// The `/` list, the model and the effort of a Claude Code Session (ticket 275): the
// entries made from what the session announces, the live session that asks for them
// and applies a change (restarting the process when it is refused), and the chat that
// keeps the history through the restart.
class ClaudeCommandsTests : public QObject {
    Q_OBJECT

private slots:
    // ---- The entries ----

    void theEntriesCarryWhereEachCommandComesFromItsHintAndADescriptionWithoutTheOriginSuffix() {
        const QVariantList items = ClaudeCommands::entries(commandsOf(claudeInitializeReply()), {});
        const QVariantMap greet = find(items, "greet");
        QCOMPARE(greet.value("source").toString(), QString("project"));
        QCOMPARE(greet.value("argumentHint").toString(), QString("<name>"));
        QVERIFY(greet.value("hasArgument").toBool());
        QCOMPARE(greet.value("description").toString(), QString("Greet someone by name (test command)"));
        QCOMPARE(greet.value("label").toString(), QString("/greet"));
        QCOMPARE(find(items, "tdd").value("source").toString(), QString("user"));
        QCOMPARE(find(items, "docs").value("source").toString(), QString("claudeAi"));
        const QVariantMap plugin = find(items, "design:ux-copy");
        QCOMPARE(plugin.value("source").toString(), QString("plugin"));
        QCOMPARE(plugin.value("plugin").toString(), QString("design"));
        QVERIFY(!plugin.value("description").toString().startsWith("("));
        QCOMPARE(find(items, "compact").value("source").toString(), QString("builtin"));
        QVERIFY(find(items, "clear").value("hasArgument").toBool()); // `[name]` is a hint
    }

    void agentsComeLastAndAreMentionedByName() {
        const QJsonObject reply = claudeInitializeReply();
        const QVariantList items = ClaudeCommands::entries(commandsOf(reply), reply.value("agents").toArray());
        const QVariantMap agent = find(items, "Explore");
        QCOMPARE(agent.value("kind").toString(), QString("agent"));
        QCOMPARE(agent.value("insert").toString(), QString("@agent-Explore"));
        QCOMPARE(items.last().toMap().value("kind").toString(), QString("agent"));
    }

    void commandsThatOnlyWorkInTheTerminalAreLeftOutByNameAndByAlias() {
        const QVariantList items = ClaudeCommands::entries(commandsOf(claudeInitializeReply()), {});
        QVERIFY(find(items, "doctor").isEmpty());
        QVERIFY(!names(items).contains("checkup"));
        QVERIFY(!find(items, "clear").isEmpty());
        // The session names more at run time.
        const QVariantList fewer = ClaudeCommands::entries(commandsOf(claudeInitializeReply()), {}, {"context"});
        QVERIFY(find(fewer, "context").isEmpty());
    }

    void aCommandOfTheUserKeepsItsNameEvenWhenTheTerminalHasOneLikeIt() {
        const QJsonArray commands{QJsonObject{{"name", "status"}, {"description", "Mine (user)"}, {"descriptionEnding", " (user)"}, {"argumentHint", ""}},
                                  QJsonObject{{"name", "theme"}, {"description", "Colors"}, {"argumentHint", ""}, {"builtin", true}}};
        const QVariantList items = ClaudeCommands::entries(commands, {});
        QCOMPARE(names(items), QStringList({"status"}));
        QVERIFY(!ClaudeCommands::isHiddenCommand("/status", ClaudeCommands::hiddenNames(commands)));
        QVERIFY(ClaudeCommands::isHiddenCommand("/theme dark", ClaudeCommands::hiddenNames(commands)));
    }

    void theFilterPutsNamesThatStartWithItFirstThenThoseThatContainItThenDescriptions() {
        const QVariantList items = ClaudeCommands::entries(commandsOf(claudeInitializeReply()), {});
        QCOMPARE(ClaudeCommands::filter(items, "").size(), items.size());
        QCOMPARE(names(ClaudeCommands::filter(items, "gr")).first(), QString("greet"));
        QCOMPARE(names(ClaudeCommands::filter(items, "GREET")), QStringList({"greet"}));
        const QStringList cop = names(ClaudeCommands::filter(items, "co"));
        QVERIFY(cop.indexOf("compact") < cop.indexOf("design:ux-copy")); // starts with / contains
        QCOMPARE(names(ClaudeCommands::filter(items, "ux-copy")), QStringList({"design:ux-copy"})); // the short name
        QVERIFY(names(ClaudeCommands::filter(items, "summarizing")).contains("compact")); // its description
        QVERIFY(ClaudeCommands::filter(items, "zzzz").isEmpty());
    }

    // ---- The live session ----

    void preparingStartsTheProcessWithoutSendingAndTheSessionAnnouncesItsCommands() {
        Rig rig;
        rig.live->prepare();
        QCOMPARE(rig.code.processes().size(), 1);
        QVERIFY(rig.process()->userTexts().isEmpty());
        QCOMPARE(rig.process()->requestSubtypes().first(), QString("initialize"));
        rig.announced();
        QVERIFY(!find(rig.live->commands(), "greet").isEmpty());
        QVERIFY(find(rig.live->commands(), "doctor").isEmpty());
        QCOMPARE(rig.live->state(), QString("idle"));
        rig.live->prepare(); // already running
        QCOMPARE(rig.code.processes().size(), 1);
    }

    void aNewListOfCommandsReplacesTheAnnouncedOne() {
        Rig rig;
        rig.live->prepare();
        rig.announced();
        rig.process()->emitLine({{"type", "system"}, {"subtype", "commands_changed"},
                                 {"commands", QJsonArray{QJsonObject{{"name", "fresh"}, {"description", "New skill (project)"},
                                                                    {"descriptionEnding", " (project)"}, {"argumentHint", "[x]"}}}}});
        QTRY_VERIFY(!find(rig.live->commands(), "fresh").isEmpty());
        QVERIFY(find(rig.live->commands(), "greet").isEmpty());
        QCOMPARE(find(rig.live->commands(), "fresh").value("argumentHint").toString(), QString("[x]"));
    }

    void theTerminalCommandsTheSessionNamesAreHiddenToo() {
        Rig rig;
        rig.live->prepare();
        rig.announced();
        QVERIFY(!find(rig.live->commands(), "context").isEmpty());
        rig.process()->emitLine({{"type", "system"}, {"subtype", "init"}, {"session_id", "982c6625-8a7f-47dd-8aa3-3dcaad5ad435"},
                                 {"model", "claude-sonnet-5-5"}, {"terminal_slash_commands", QJsonArray{"context"}}});
        QTRY_VERIFY(find(rig.live->commands(), "context").isEmpty());
        QVERIFY(rig.live->hiddenCommands().contains("context"));
    }

    void theModelInUseIsTheOneThePickedOrTheOneTheSessionSaidItUses() {
        Rig rig;
        rig.live->prepare();
        rig.announced();
        QCOMPARE(names(rig.live->models(), "value"), QStringList({"default", "opus", "fable", "sonnet", "haiku"}));
        QCOMPARE(rig.live->modelValue(), QString("default"));
        rig.process()->emitLine({{"type", "system"}, {"subtype", "init"}, {"session_id", "x"}, {"model", "claude-sonnet-5-5"}});
        QTRY_COMPARE(rig.live->modelValue(), QString("sonnet"));
        QCOMPARE(rig.live->models().at(3).toMap().value("name").toString(), QString("Sonnet 5.5"));
        QCOMPARE(rig.live->models().at(3).toMap().value("efforts").toStringList(),
                 QStringList({"low", "medium", "high", "xhigh", "max"}));
    }

    void aModelPickedBeforeTheProcessExistsIsWhatItStartsWith() {
        Rig rig;
        rig.live->setModel("haiku");
        rig.live->setEffort("low");
        QVERIFY(rig.code.processes().isEmpty());
        rig.live->send("hi");
        QCOMPARE(rig.process()->options().model, QString("haiku"));
        QCOMPARE(rig.process()->options().effort, QString("low"));
    }

    void aRunningProcessIsAskedToChangeModelAndEffortWithoutRestarting() {
        Rig rig;
        rig.live->prepare();
        rig.announced();
        rig.live->setModel("haiku");
        rig.live->setEffort("high");
        QTRY_COMPARE(rig.process()->requests("set_model").size(), 1);
        QCOMPARE(rig.process()->requests("set_model").first().value("model").toString(), QString("haiku"));
        QTRY_COMPARE(rig.process()->requests("apply_flag_settings").size(), 1);
        QCOMPARE(rig.process()->requests("apply_flag_settings").first().value("settings").toObject().value("effortLevel").toString(),
                 QString("high"));
        QCOMPARE(rig.live->modelValue(), QString("haiku"));
        QCOMPARE(rig.live->effort(), QString("high"));
        QTest::qWait(30);
        QCOMPARE(rig.code.processes().size(), 1);
        QVERIFY(!rig.process()->inputClosed());
    }

    void pickingDefaultAsksTheSessionToGoBackToItsDefault() {
        Rig rig;
        rig.live->prepare();
        rig.announced();
        rig.live->setModel("haiku");
        rig.live->setModel("default");
        QTRY_COMPARE(rig.process()->requests("set_model").size(), 2);
        QVERIFY(rig.process()->requests("set_model").last().value("model").isNull());
    }

    void aModelTheSessionDoesNotKnowIsRefusedAndTheOldOneStays() {
        Rig rig;
        rig.live->prepare();
        rig.announced();
        rig.process()->setControlError("set_model", "not_found", "Model 'nope' not found");
        QSignalSpy refused(rig.live.get(), &ClaudeLiveSession::settingRefused);
        rig.live->setModel("nope");
        QTRY_COMPARE(refused.count(), 1);
        QCOMPARE(refused.first().first().toString(), QString("model"));
        QCOMPARE(rig.live->modelValue(), QString("default"));
        QTest::qWait(30);
        QCOMPARE(rig.code.processes().size(), 1);
        QVERIFY(!rig.process()->inputClosed());
    }

    void aModelTheRunningProcessWillNotTakeRestartsTheSameSessionAndKeepsTheHistory() {
        Rig rig(CLAUDE_STREAM("a_plain_text"));
        rig.live->send("Reply with exactly: pong");
        QTRY_VERIFY(rig.live->confirmed());
        QTRY_VERIFY(!rig.live->running());
        const int turns = rig.conversation.turns().size();
        const QString id = rig.live->sessionId();
        FakeClaudeProcess *old = rig.process();
        old->setControlError("set_model", "unsupported_request", "not supported");
        rig.live->setModel("haiku");
        QTRY_VERIFY(old->inputClosed());
        QCOMPARE(rig.code.processes().size(), 1); // the new one starts when the old one is gone
        QCOMPARE(rig.live->state(), QString("starting"));
        old->finish(0);
        QTRY_COMPARE(rig.code.processes().size(), 2);
        QCOMPARE(rig.process()->options().resumeId, id);
        QVERIFY(!rig.process()->options().fork);
        QCOMPARE(rig.process()->options().model, QString("haiku"));
        QCOMPARE(rig.conversation.turns().size(), turns);
        QVERIFY(rig.live->error().isEmpty()); // leaving on purpose is not a failure
        QCOMPARE(rig.process()->requestSubtypes().first(), QString("initialize"));
    }

    void aRestartWaitsForTheTurnThatIsRunningAndWritesWhatWaitedToTheNewProcess() {
        Rig rig;
        rig.live->send("a long task");
        rig.announced();
        FakeClaudeProcess *old = rig.process();
        old->setControlError("apply_flag_settings", "unsupported_request", "no");
        rig.live->setEffort("max");
        QTest::qWait(40);
        QVERIFY(!old->inputClosed()); // the turn is still going
        rig.live->send("and then this");
        old->emitLine(result("982c6625-8a7f-47dd-8aa3-3dcaad5ad435"));
        QTest::qWait(40);
        // The message queued behind the turn has to run first: the restart waits for it.
        QVERIFY(!old->inputClosed());
        old->emitLine({{"type", "command_lifecycle"}, {"command_uuid", old->userUuids().last()}, {"state", "started"}});
        old->emitLine(result("982c6625-8a7f-47dd-8aa3-3dcaad5ad435"));
        QTRY_VERIFY(old->inputClosed());
        old->finish(0);
        QTRY_COMPARE(rig.code.processes().size(), 2);
        QCOMPARE(rig.process()->options().effort, QString("max"));
        QCOMPARE(rig.process()->options().resumeId, QString("982c6625-8a7f-47dd-8aa3-3dcaad5ad435"));
    }

    void aMessageSentWhileTheProcessIsBeingReplacedGoesToTheNewOne() {
        Rig rig(CLAUDE_STREAM("a_plain_text"));
        rig.live->send("first");
        QTRY_VERIFY(rig.live->confirmed());
        QTRY_VERIFY(!rig.live->running());
        FakeClaudeProcess *old = rig.process();
        old->setControlError("set_model", "unsupported_request", "no");
        rig.live->setModel("haiku");
        QTRY_VERIFY(old->inputClosed());
        const int writtenToOld = old->userTexts().size();
        rig.live->send("while it restarts");
        QCOMPARE(old->userTexts().size(), writtenToOld);
        old->finish(0);
        QTRY_COMPARE(rig.code.processes().size(), 2);
        QCOMPARE(rig.process()->userTexts(), QStringList({"while it restarts"}));
    }

    // ---- /clear ----

    void clearMakesTheProcessAnotherConversationAndTheTabFollowsItsNewId() {
        Rig rig(CLAUDE_STREAM("g_slash_clear"));
        rig.live->send("Reply with exactly: pong");
        QTRY_VERIFY(rig.live->confirmed());
        const QString before = rig.live->sessionId();
        QSignalSpy changed(rig.live.get(), &ClaudeLiveSession::sessionIdChanged);
        rig.live->send("/clear");
        QTRY_COMPARE(changed.count(), 1);
        const QString after = changed.first().first().toString();
        QCOMPARE(changed.first().last().toString(), before);
        QVERIFY(after != before);
        // The id the recording's new `init` and `result` carry: the lines in between name others
        // (the id the /clear command ran under, the reset's own), which are not the session.
        QCOMPARE(after, QString("f397a490-ef88-4218-8614-bdc0d7baa206"));
        QCOMPARE(rig.live->sessionId(), after);
        QTRY_VERIFY(!rig.live->running());
        QCOMPARE(changed.count(), 1);
        // The screen starts again with the command as its first turn.
        QCOMPARE(rig.conversation.turns().size(), 1);
        QCOMPARE(rig.conversation.turns().first().text, QString("/clear"));
        // A restart from here resumes the new conversation.
        rig.process()->setControlError("set_model", "unsupported_request", "no");
        rig.live->setModel("haiku");
        QTRY_VERIFY(rig.process()->inputClosed());
        rig.process()->finish(0);
        QTRY_COMPARE(rig.code.processes().size(), 2);
        QCOMPARE(rig.process()->options().resumeId, after);
    }

    // ---- The chat ----

    void theChatRestartsWithTheNewModelResumingTheSessionAndTheTabKeepsItsHistory() {
        Harness h;
        h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
        h.claudeCode.setAnswer(CLAUDE_STREAM("a_plain_text"));
        h.claudeCode.setOnStart([](FakeClaudeProcess *p) { p->setControlReply("initialize", claudeInitializeReply()); });
        QVERIFY(QTest::qWaitFor([&] { return h.claudeSessions.loaded(); }, 5000));
        h.workspace.openClaudeSession(kSession);
        QTRY_COMPARE(h.chat.activeTurns().size(), 2);
        QTRY_VERIFY(!h.chat.activeLoading());
        h.chat.setDraft("pong please");
        h.chat.send();
        QTRY_VERIFY(h.claudeCode.last() && h.claudeCode.last()->userTexts() == QStringList({"pong please"}));
        QTRY_VERIFY(!h.chat.activeClaude().value("running").toBool());
        const int turns = h.chat.activeTurns().size();
        QCOMPARE(turns, 3);
        QTRY_VERIFY(h.chat.claudeModelInfo().value("announced").toBool());
        QCOMPARE(h.chat.claudeModelInfo().value("model").toMap().value("name").toString().isEmpty(), false);
        FakeClaudeProcess *old = h.claudeCode.last();
        old->setControlError("set_model", "unsupported_request", "no");
        h.chat.chooseClaudeModel("haiku");
        QTRY_VERIFY(old->inputClosed());
        QVERIFY(h.chat.claudeModelInfo().value("restarting").toBool());
        old->finish(0);
        QTRY_COMPARE(h.claudeCode.processes().size(), 2);
        FakeClaudeProcess *fresh = h.claudeCode.last();
        QCOMPARE(fresh->options().resumeId, kSession);
        QCOMPARE(fresh->options().model, QString("haiku"));
        QCOMPARE(h.chat.activeTurns().size(), turns); // nothing lost, nothing repeated
        QTRY_COMPARE(h.chat.claudeModelInfo().value("model").toMap().value("name").toString(), QString("Haiku 5.5"));
        QCOMPARE(h.chat.activeKind(), QString("claude"));
        QVERIFY(h.chat.activeClaude().value("error").toMap().isEmpty());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theModelSlashCommandAndTheChipsUseTheSameSwitchAndTheOtherCommandsAreSentAsText() {
        Harness h;
        h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
        h.claudeCode.setOnStart([](FakeClaudeProcess *p) { p->setControlReply("initialize", claudeInitializeReply()); });
        QVERIFY(QTest::qWaitFor([&] { return h.claudeSessions.loaded(); }, 5000));
        h.workspace.openClaudeSession(kSession);
        h.chat.prepareClaude();
        QTRY_VERIFY(h.chat.claudeModelInfo().value("announced").toBool());
        FakeClaudeProcess *process = h.claudeCode.last();
        h.chat.setDraft("/model sonnet");
        h.chat.send();
        QTRY_COMPARE(process->requests("set_model").size(), 1);
        QVERIFY(process->userTexts().isEmpty()); // not sent as a message
        QCOMPARE(h.chat.draft(), QString());
        h.chat.setDraft("/effort high");
        h.chat.send();
        QTRY_COMPARE(process->requests("apply_flag_settings").size(), 1);
        QVERIFY(process->userTexts().isEmpty());
        QSignalSpy picker(&h.chat, &Chat::claudeModelPickerRequested);
        h.chat.setDraft("/model");
        h.chat.send();
        QCOMPARE(picker.count(), 1);
        QVERIFY(process->userTexts().isEmpty());
        h.chat.setDraft("/greet Ana");
        h.chat.send();
        QTRY_COMPARE(process->userTexts(), QStringList({"/greet Ana"}));
        h.chat.setDraft("/doctor");
        h.chat.send();
        QCOMPARE(process->userTexts().size(), 1); // never sent
        QCOMPARE(h.chat.draft(), QString("/doctor"));
        QVERIFY(h.chat.sendError() == "terminalOnly");
    }

    void clearInATabMovesTheTabToTheNewSessionId() {
        Harness h;
        h.claudeFolder.addTranscript("tool_trace_session", kSession, kCwd, QDateTime::currentDateTimeUtc().addSecs(-3 * 3600));
        h.claudeCode.setAnswer(CLAUDE_STREAM("g_slash_clear"));
        QVERIFY(QTest::qWaitFor([&] { return h.claudeSessions.loaded(); }, 5000));
        h.workspace.openClaudeSession(kSession);
        QTRY_VERIFY(!h.chat.activeLoading());
        h.chat.setDraft("hello");
        h.chat.send();
        QTRY_VERIFY(h.claudeCode.last());
        QTRY_VERIFY(h.chat.claudeLive(kSession) && h.chat.claudeLive(kSession)->confirmed());
        QTRY_VERIFY(!h.chat.activeClaude().value("running").toBool());
        h.chat.setDraft("/clear");
        h.chat.send();
        QTRY_VERIFY(h.chat.activeClaude().value("id").toString() != kSession);
        const QString now = h.chat.activeClaude().value("id").toString();
        QCOMPARE(now, QString("f397a490-ef88-4218-8614-bdc0d7baa206"));
        QVERIFY(h.chat.claudeLive(now) != nullptr);
        QVERIFY(h.chat.claudeLive(kSession) == nullptr);
        QCOMPARE(h.workspace.activeClaudeSessionId(), now);
    }
};

QTEST_MAIN(ClaudeCommandsTests)
#include "claudecommands_tests.moc"

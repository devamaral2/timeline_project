#include <QJsonArray>
#include <QSignalSpy>
#include <QtTest>

#include "claudelive.h"
#include "claudestream.h"
#include "fakeclaudecode.h"

namespace {

// A session's live process on the fake client, with the conversation it feeds.
struct Rig {
    FakeClaudeCode code;
    ClaudeConversation conversation;
    ClaudeStartOptions options;
    std::unique_ptr<ClaudeLiveSession> live;

    explicit Rig(const QString &fixture = {}) {
        if (!fixture.isEmpty())
            code.setAnswer(fixture);
        options.cwd = "/home/user/project";
        options.resumeId = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";
        live = std::make_unique<ClaudeLiveSession>(&code, &conversation, options);
    }
    FakeClaudeProcess *process() const { return code.last(); }
    QList<Turn> turns() const { return conversation.turns(); }
};

QJsonObject delta(const QString &text) {
    return {{"type", "stream_event"},
            {"event", QJsonObject{{"type", "content_block_delta"},
                                  {"delta", QJsonObject{{"type", "text_delta"}, {"text", text}}}}}};
}

// The CLI answers the control requests of a subtype in the order given: "" accepts, else refuses.
void answerRequests(FakeClaudeProcess *process, const QString &subtype, const QStringList &errorCodes) {
    QStringList ids;
    for (const QJsonObject &object : process->sent())
        if (object.value("type").toString() == "control_request"
            && object.value("request").toObject().value("subtype").toString() == subtype)
            ids << object.value("request_id").toString();
    QCOMPARE(ids.size(), errorCodes.size());
    for (int i = 0; i < ids.size(); ++i) {
        QJsonObject envelope{{"request_id", ids[i]}, {"subtype", errorCodes[i].isEmpty() ? "success" : "error"}};
        if (!errorCodes[i].isEmpty()) {
            envelope.insert("error_code", errorCodes[i]);
            envelope.insert("error", "refused");
        } else {
            envelope.insert("response", QJsonObject());
        }
        process->emitLine({{"type", "control_response"}, {"response", envelope}});
    }
}

// Answers the n-th (from 0) control request of a subtype: "" accepts, else refuses with that code.
void answerNth(FakeClaudeProcess *process, const QString &subtype, int n, const QString &errorCode,
               const QJsonObject &body = {}) {
    QStringList ids;
    for (const QJsonObject &object : process->sent())
        if (object.value("type").toString() == "control_request"
            && object.value("request").toObject().value("subtype").toString() == subtype)
            ids << object.value("request_id").toString();
    QVERIFY(n < ids.size());
    QJsonObject envelope{{"request_id", ids[n]}, {"subtype", errorCode.isEmpty() ? "success" : "error"}};
    if (errorCode.isEmpty()) {
        envelope.insert("response", body);
    } else {
        envelope.insert("error_code", errorCode);
        envelope.insert("error", "refused");
    }
    process->emitLine({{"type", "control_response"}, {"response", envelope}});
}

} // namespace

// The live `claude` of a session tab, on the fake client and the recorded streams.
class ClaudeLiveTests : public QObject {
    Q_OBJECT

private slots:
    void nothingStartsUntilTheFirstMessage() {
        Rig rig;
        QVERIFY(rig.code.processes().isEmpty());
        QCOMPARE(rig.live->state(), QString("none"));
        QVERIFY(!rig.live->alive());
    }

    void theFirstMessageStartsTheProcessInTheSessionFolderResumingItsIdAndShowsTheTurnAtOnce() {
        Rig rig;
        rig.live->send("Fix the bug");
        QCOMPARE(rig.code.processes().size(), 1);
        QCOMPARE(rig.process()->options().cwd, QString("/home/user/project"));
        QCOMPARE(rig.process()->options().resumeId, QString("982c6625-8a7f-47dd-8aa3-3dcaad5ad435"));
        QVERIFY(!rig.process()->options().fork);
        QCOMPARE(rig.process()->userTexts(), QStringList({"Fix the bug"}));
        QCOMPARE(rig.process()->requestSubtypes().first(), QString("initialize"));
        QCOMPARE(rig.turns().size(), 1);
        QCOMPARE(rig.turns().first().text, QString("Fix the bug"));
        QCOMPARE(rig.turns().first().status, QString("running"));
        QVERIFY(rig.live->running());
    }

    void initializeAnswersWithoutTheAccount() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        QVERIFY(!rig.live->initializeInfo().contains("account"));
        QVERIFY(rig.live->initializeInfo().contains("commands"));
        QCOMPARE(rig.live->state(), QString("running"));
    }

    // A turn's `modelUsage` has one entry per model that was called, background ones too (a small one for
    // titles): the model of the turn is the one that answered it, not the first name in the object.
    void theModelOfATurnIsTheOneThatAnsweredIt_data() {
        QTest::addColumn<bool>("announced");
        QTest::newRow("the model of the answer") << true;
        QTest::newRow("nobody said: the one that wrote the most") << false;
    }
    void theModelOfATurnIsTheOneThatAnsweredIt() {
        QFETCH(bool, announced);
        Rig rig;
        rig.live->send("oi");
        if (announced)
            rig.process()->emitLine({{"type", "assistant"}, {"message", QJsonObject{{"model", "claude-opus-5-5"}, {"content", "pronto"}}}});
        const auto model = [](int output, int window) { return QJsonObject{{"outputTokens", output}, {"contextWindow", window}}; };
        // When the answer names it, even a background model that wrote more does not take its place.
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"is_error", false}, {"num_turns", 1},
                                 {"modelUsage", QJsonObject{{"claude-haiku-5-5", model(announced ? 5000 : 3, 200000)},
                                                            {"claude-opus-5-5", model(900, 1000000)}}}});
        QTRY_VERIFY(!rig.live->running());
        QCOMPARE(rig.live->usage().value("model").toString(), QString("claude-opus-5-5"));
        QCOMPARE(rig.live->usage().value("contextWindow").toLongLong(), 1000000);
    }

    // The end of stderr is kept: a secret the cut would halve is taken out before it.
    void theKeptEndOfStderrDoesNotHoldHalfASecret() {
        Rig rig;
        rig.live->send("oi");
        const QString value = "abcdefghij0123456789abcdefghij";
        rig.process()->emitStderr("DEPLOY_TOKEN=" + value + QString(1980, '.'));
        rig.process()->finish(1);
        QTRY_VERIFY(!rig.live->running());
        QVERIFY2(!rig.live->error().value("detail").toString().contains("0123456789"), "half a secret was kept");
    }

    void theEndOfATurnRecordsStatusUsageAndCost() {
        Rig rig(CLAUDE_STREAM("a_plain_text"));
        rig.live->send("Reply with exactly: pong");
        QTRY_VERIFY(!rig.live->running());
        const Turn turn = rig.turns().first();
        QCOMPARE(turn.message, QString("pong"));
        QCOMPARE(turn.status, QString("done"));
        QVERIFY(turn.traceDurationMs >= 0);
        const QVariantMap usage = rig.live->usage();
        QVERIFY(usage.value("costUsd").toDouble() > 0);
        QCOMPARE(usage.value("model").toString(), QString("claude-haiku-5-5"));
        QVERIFY(usage.value("contextWindow").toLongLong() > 0);
        QVERIFY(usage.value("outputTokens").toLongLong() > 0);
        QCOMPARE(rig.conversation.usageOf(turn.id).value("costUsd"), usage.value("costUsd"));
        QCOMPARE(rig.live->state(), QString("idle"));
        QVERIFY(rig.live->confirmed());
        // The right bar's context and cost read the same result.
        const ClaudeConversation::Usage bar = rig.conversation.usage();
        QVERIFY(bar.turnCostUsd > 0);
        QVERIFY(bar.contextWindow > 0);
    }

    void textIsShownWhileItIsBeingWrittenAndTheBurstIsCoalesced() {
        Rig rig;
        rig.live->send("hi");
        QSignalSpy changes(&rig.conversation, &ClaudeConversation::changed);
        rig.process()->emitLine(delta("Hel"));
        rig.process()->emitLine(delta("lo"));
        rig.process()->emitLine(delta(" there"));
        QCOMPARE(changes.count(), 0); // not once per delta
        QTRY_COMPARE(changes.count(), 1);
        QCOMPARE(rig.turns().first().message, QString("Hello there"));
    }

    void messagesSentDuringATurnWaitInTheQueueAndRunInOrderMergedLikeTheCliDoes() {
        Rig rig;
        rig.process(); // none yet
        rig.live->send("first");
        rig.live->send("second");
        rig.live->send("third");
        QCOMPARE(rig.live->queue().size(), 2);
        QCOMPARE(rig.live->queue().first().toMap().value("text").toString(), QString("second"));
        QCOMPARE(rig.process()->userTexts(), QStringList({"first", "second", "third"})); // all written, in order
        QCOMPARE(rig.turns().size(), 1);

        QVERIFY(rig.process()->loadFixture(CLAUDE_STREAM("k_queued_messages")));
        rig.process()->playThroughResult(); // the first turn ends, the two others are still queued
        QCOMPARE(rig.live->queue().size(), 2);
        QVERIFY(rig.live->running());
        rig.process()->playRest();
        QVERIFY(rig.live->queue().isEmpty());
        QCOMPARE(rig.turns().size(), 2);
        QCOMPARE(rig.turns().last().text, QString("second\nthird")); // one turn: the CLI joined them
        QCOMPARE(rig.turns().last().message, QString("two\nthree"));
        QVERIFY(!rig.live->running());
    }

    void aQueuedMessageCanBeWithdrawn() {
        Rig rig;
        rig.live->send("first");
        const QString uuid = rig.live->send("second");
        rig.live->removeQueued(uuid);
        QVERIFY(rig.live->queue().isEmpty());
        QCOMPARE(rig.process()->requests("cancel_async_message").first().value("message_uuid").toString(), uuid);
    }

    void interruptAsksTheCliAndTheAbortedTurnIsInterruptedNotFailed() {
        Rig rig;
        rig.live->send("count to forty");
        QVERIFY(rig.process()->loadFixture(CLAUDE_STREAM("e_interrupt")));
        rig.process()->playUntilResult();
        rig.live->interrupt();
        QCOMPARE(rig.process()->requests("interrupt").size(), 1);
        rig.process()->playThroughResult();
        QCOMPARE(rig.turns().first().status, QString("interrupted"));
        QVERIFY(rig.live->error().isEmpty());
        QVERIFY(!rig.live->running());
        // The process is still there: the next message goes to it.
        rig.live->send("again");
        QCOMPARE(rig.code.processes().size(), 1);
        QCOMPARE(rig.process()->userTexts().last(), QString("again"));
    }

    void interruptingWithNothingRunningDoesNothing() {
        Rig rig;
        rig.live->interrupt();
        rig.live->send("hi");
        rig.process()->loadFixture(CLAUDE_STREAM("a_plain_text"));
        rig.process()->playThroughResult();
        rig.live->interrupt();
        QCOMPARE(rig.process()->requests("interrupt").size(), 0);
    }

    void anApiErrorEndsTheTurnWithItsKindItsTextAndATryAgain() {
        Rig rig(CLAUDE_STREAM("i1_error_invalid_model"));
        rig.live->send("hello");
        QTRY_VERIFY(!rig.live->running());
        QCOMPARE(rig.turns().first().status, QString("failed"));
        const QVariantMap error = rig.live->error();
        QCOMPARE(error.value("kind").toString(), QString("model"));
        QVERIFY(error.value("detail").toString().contains("issue with the selected model"));
        QCOMPARE(error.value("turnId").toString(), rig.turns().first().id);
        QVERIFY(error.value("retryable").toBool());
        QCOMPARE(rig.live->state(), QString("idle")); // the process is alive
        // Try again: the same text is sent again as a new turn and the error is gone.
        rig.live->retry();
        QCOMPARE(rig.process()->userTexts(), QStringList({"hello", "hello"}));
        QVERIFY(rig.live->error().isEmpty());
        QCOMPARE(rig.turns().size(), 2);
    }

    void notBeingSignedInSaysWhatToRunInATerminal() {
        Rig rig(CLAUDE_STREAM("o_not_logged_in"));
        rig.live->send("hello");
        QTRY_VERIFY(!rig.live->running());
        QCOMPARE(rig.live->error().value("kind").toString(), QString("auth"));
        QCOMPARE(rig.live->error().value("command").toString(), QString("claude auth login"));
    }

    void aSessionTheCliDoesNotKnowIsNotWorthRetrying() {
        Rig rig(CLAUDE_STREAM("i2_bad_resume_id"));
        rig.live->send("hello");
        QTRY_VERIFY(!rig.live->running());
        QCOMPARE(rig.live->error().value("kind").toString(), QString("notFound"));
        QVERIFY(!rig.live->error().value("retryable").toBool());
    }

    void aProcessThatEndsMidTurnFailsTheTurnWithWhatItSaidAndTheNextMessageStartsAnother() {
        Rig rig;
        rig.live->send("do it");
        QSignalSpy pid(rig.live.get(), &ClaudeLiveSession::pidChanged);
        rig.process()->emitStderr("Segmentation fault");
        rig.process()->finish(139);
        QCOMPARE(rig.turns().first().status, QString("failed"));
        QCOMPARE(rig.live->error().value("kind").toString(), QString("process"));
        QVERIFY(rig.live->error().value("detail").toString().contains("Segmentation fault"));
        QCOMPARE(rig.live->state(), QString("ended"));
        QCOMPARE(pid.last().at(0).toLongLong(), qint64(0));
        rig.live->retry();
        QCOMPARE(rig.code.processes().size(), 2);
        QCOMPARE(rig.process()->userTexts(), QStringList({"do it"}));
        QCOMPARE(rig.process()->options().resumeId, rig.options.resumeId);
    }

    void aProcessThatEndsWhileIdleIsNotAnError() {
        Rig rig(CLAUDE_STREAM("a_plain_text"));
        rig.live->send("ping");
        QTRY_VERIFY(!rig.live->running());
        rig.process()->finish(0);
        QVERIFY(rig.live->error().isEmpty());
        QCOMPARE(rig.live->state(), QString("ended"));
    }

    void aMissingClaudeIsSaidAsSuch() {
        Rig rig;
        rig.code.setStartFailure("No such file or directory");
        rig.live->send("hello");
        QTRY_COMPARE(rig.live->error().value("kind").toString(), QString("missing"));
        QCOMPARE(rig.turns().first().status, QString("failed"));
        QVERIFY(!rig.live->running());
    }

    void forkingStartsAFreshSessionFromTheOldOneAndLaterRestartsResumeTheFork() {
        FakeClaudeCode code;
        code.setAnswer(CLAUDE_STREAM("h3_fork_with_session_id"));
        ClaudeConversation conversation;
        ClaudeStartOptions options;
        options.cwd = "/home/user/project";
        options.resumeId = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";
        options.fork = true;
        options.sessionId = "164654fb-4f7f-449f-bb25-9345b2d60dd9";
        ClaudeLiveSession live(&code, &conversation, options);
        QCOMPARE(live.sessionId(), options.sessionId);
        live.send("continue here");
        QCOMPARE(code.last()->options().resumeId, options.resumeId);
        QVERIFY(code.last()->options().fork);
        QCOMPARE(code.last()->options().sessionId, options.sessionId);
        QTRY_VERIFY(live.confirmed());
        QTRY_VERIFY(!live.running());
        code.last()->finish(0);
        live.send("and again");
        QCOMPARE(code.processes().size(), 2);
        QCOMPARE(code.last()->options().resumeId, options.sessionId);
        QVERIFY(!code.last()->options().fork);
        QVERIFY(code.last()->options().sessionId.isEmpty());
    }

    void writesWaitWhileHeldAndGoOutInOrderWhenReleased() {
        Rig rig;
        rig.live->setHeld(true);
        rig.live->send("one");
        rig.live->send("two");
        QCOMPARE(rig.code.processes().size(), 1); // the process may start meanwhile
        QCOMPARE(rig.process()->userTexts(), QStringList());
        rig.live->setHeld(false);
        QCOMPARE(rig.process()->userTexts(), QStringList({"one", "two"}));
    }

    void closingATabWithATurnRunningInterruptsClosesTheInputAndReleasesThePid() {
        Rig rig;
        rig.live->send("long task");
        QSignalSpy pid(rig.live.get(), &ClaudeLiveSession::pidChanged);
        FakeClaudeProcess *process = rig.process();
        rig.live->close();
        QCOMPARE(process->requests("interrupt").size(), 1);
        QVERIFY(process->inputClosed());
        QCOMPARE(pid.count(), 1);
        QCOMPARE(pid.first().at(0).toLongLong(), qint64(0));
        QCOMPARE(pid.first().at(1).toLongLong(), process->pid());
    }

    void theOwnPidIsAnnouncedWhenTheProcessStarts() {
        Rig rig;
        QSignalSpy pid(rig.live.get(), &ClaudeLiveSession::pidChanged);
        rig.live->send("hi");
        QCOMPARE(pid.count(), 1);
        QCOMPARE(pid.first().at(0).toLongLong(), rig.process()->pid());
        QCOMPARE(rig.live->pid(), rig.process()->pid());
    }

    void everyEventLineAndEveryHostRequestReachesLaterTickets() {
        Rig rig;
        rig.live->send("hi");
        QSignalSpy events(rig.live.get(), &ClaudeLiveSession::event);
        QSignalSpy asked(rig.live.get(), &ClaudeLiveSession::controlRequest);
        rig.process()->emitLine({{"type", "system"}, {"subtype", "commands_changed"}});
        QCOMPARE(events.count(), 1);
        QCOMPARE(events.first().at(0).toJsonObject().value("subtype").toString(), QString("commands_changed"));
        const QString id = rig.process()->askHost({{"subtype", "can_use_tool"}, {"tool_name", "Write"}});
        QCOMPARE(asked.count(), 1);
        QCOMPARE(asked.first().at(0).toString(), id);
        QCOMPARE(events.count(), 1); // the envelope is not an event
    }

    void aToolTurnFromTheLiveStreamBuildsTheSameEntriesAsATranscript() {
        Rig rig(CLAUDE_STREAM("b_readonly_tool"));
        rig.live->send("read notes.txt");
        QTRY_VERIFY(!rig.live->running());
        const Turn turn = rig.turns().first();
        QVERIFY(!turn.traceEntries.isEmpty());
        QCOMPARE(turn.traceEntries.first().source, QString("read"));
        QCOMPARE(turn.traceEntries.first().status, QString("done"));
        QVERIFY(!turn.message.isEmpty());
    }
    // ---- Review of #278 ----

    void aMessageWithdrawnBeforeTheChildIsUpIsNeverWrittenToIt() {
        Rig rig;
        rig.code.holdStart(true);
        rig.live->send("first");
        const QString second = rig.live->send("second");
        rig.live->removeQueued(second);
        QVERIFY(rig.live->queue().isEmpty());
        rig.process()->startNow(7101);
        QTRY_VERIFY(rig.process()->alive());
        QTRY_COMPARE(rig.process()->userTexts(), QStringList({"first"}));
        QVERIFY(rig.process()->requests("cancel_async_message").isEmpty());
    }

    void aModelPickedWhileTheChildIsStartingReachesItBeforeTheFirstMessage() {
        Rig rig;
        rig.code.holdStart(true);
        rig.live->send("hello");
        rig.live->setModel("opus");
        rig.live->setEffort("high");
        rig.process()->startNow(7102);
        QTRY_COMPARE(rig.process()->userTexts(), QStringList({"hello"}));
        QStringList order;
        for (const QJsonObject &object : rig.process()->sent()) {
            if (object.value("type").toString() == "user")
                order << "user";
            else if (object.value("type").toString() == "control_request")
                order << object.value("request").toObject().value("subtype").toString();
        }
        QCOMPARE(order, QStringList({"initialize", "set_model", "apply_flag_settings", "user"}));
    }
    void whenTwoModeChoicesAreRefusedTheChipReturnsToTheModeTheCliConfirmed() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        rig.live->setPermissionMode("plan");
        rig.live->setPermissionMode("acceptEdits");
        QCOMPARE(rig.live->permissionMode(), QString("acceptEdits"));
        answerRequests(rig.process(), "set_permission_mode", {"invalid_mode", "invalid_mode"});
        QCOMPARE(rig.live->permissionMode(), QString("default"));
        QCOMPARE(rig.live->options().permissionMode, QString("default"));
    }

    void anAcceptedModeStaysWhenALaterChoiceIsRefused() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        rig.live->setPermissionMode("plan");
        rig.live->setPermissionMode("acceptEdits");
        answerRequests(rig.process(), "set_permission_mode", {"", "invalid_mode"});
        QCOMPARE(rig.live->permissionMode(), QString("plan"));
        QCOMPARE(rig.live->options().permissionMode, QString("plan"));
    }

    void anOlderModelRefusalDoesNotUndoANewerAcceptedChoice() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        QSignalSpy refused(rig.live.get(), &ClaudeLiveSession::settingRefused);
        rig.live->setModel("model-b");
        rig.live->setModel("model-c");
        answerRequests(rig.process(), "set_model", {"not_found", ""});
        QCOMPARE(rig.live->options().model, QString("model-c"));
        QCOMPARE(refused.count(), 0); // the choice the user sees was accepted
    }

    void aRefusedModelChoiceReturnsToTheLastAcceptedOne() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        rig.live->setModel("model-b");
        rig.live->setModel("model-c");
        answerRequests(rig.process(), "set_model", {"", "not_found"});
        QCOMPARE(rig.live->options().model, QString("model-b"));
    }

    void anOlderEffortRefusalDoesNotUndoANewerAcceptedChoice() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        rig.live->setEffort("low");
        rig.live->setEffort("high");
        answerRequests(rig.process(), "apply_flag_settings", {"invalid_effort", ""});
        QCOMPARE(rig.live->effort(), QString("high"));
    }

    void aRefusedEffortChoiceReturnsToTheLastAcceptedOne() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        rig.live->setEffort("low");
        rig.live->setEffort("high");
        answerRequests(rig.process(), "apply_flag_settings", {"", "invalid_effort"});
        QCOMPARE(rig.live->effort(), QString("low"));
    }
    void aChildThatRefusesInitializationIsReportedAndReplacedOnRetry() {
        Rig rig;
        rig.code.setOnStart([](FakeClaudeProcess *process) {
            process->setControlError("initialize", "invalid_request", "initialize failed");
        });
        QSignalSpy changes(rig.live.get(), &ClaudeLiveSession::changed);
        rig.live->prepare();
        FakeClaudeProcess *first = rig.process();
        QTRY_VERIFY(first->terminated());
        QCOMPARE(rig.live->error().value("kind").toString(), QString("process"));
        QVERIFY(rig.live->error().value("detail").toString().contains("initialize failed"));
        QVERIFY(rig.live->error().value("turnId").toString().isEmpty());
        QVERIFY(rig.live->error().value("retryable").toBool());
        first->finish(143); // the SIGTERM took effect
        QCOMPARE(rig.live->state(), QString("ended"));
        QVERIFY(!rig.live->error().isEmpty());
        rig.code.setOnStart({});
        rig.live->start(); // the strip's "try again"
        QCOMPARE(rig.code.processes().size(), 2);
        QTRY_COMPARE(rig.live->state(), QString("idle"));
        QVERIFY(rig.live->error().isEmpty());
    }

    void aSessionDestroyedWhileInitializeIsPendingIsNotTouchedWhenTheChildAnswers() {
        FakeClaudeCode code;
        ClaudeConversation conversation;
        ClaudeStartOptions options;
        options.cwd = "/home/user/project";
        options.resumeId = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";
        FakeClaudeProcess *child = nullptr;
        code.setOnStart([&](FakeClaudeProcess *process) {
            process->setAnswerControl(false);
            child = process;
        });
        auto live = std::make_unique<ClaudeLiveSession>(&code, &conversation, options);
        live->prepare();
        QVERIFY(child);
        live->close(); // the tab closes: the child is left to leave by itself
        const QStringList ids = [&] {
            QStringList out;
            for (const QJsonObject &object : child->sent())
                out << object.value("request_id").toString();
            return out;
        }();
        live.reset(); // the session is gone while the child still owes its answers
        for (const QString &id : ids)
            child->emitLine({{"type", "control_response"},
                             {"response", QJsonObject{{"request_id", id}, {"subtype", "success"},
                                                      {"response", QJsonObject{{"commands", QJsonArray()}}}}}});
        child->finish(0);
        QVERIFY(true); // nothing crashed: the callbacks left the destroyed session alone
    }
    void tryAgainOnAFailedTurnSendsThatTurnNotTheLastMessageQueuedBehindIt() {
        Rig rig;
        rig.live->send("first prompt");
        rig.live->send("queued prompt"); // typed while the first runs
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"is_error", true},
                                 {"result", "something broke"}, {"session_id", "s"}});
        QCOMPARE(rig.live->error().value("turnId").toString(), rig.turns().first().id);
        rig.live->retry();
        QCOMPARE(rig.process()->userTexts().last(), QString("first prompt"));
    }

    void aQueuedMessageWithdrawnAsTheCliStartsItIsStillShownAsAStartedTurn() {
        Rig rig;
        rig.live->send("first");
        const QString second = rig.live->send("second");
        rig.process()->setAnswerControl(false);
        rig.live->removeQueued(second);
        QVERIFY(rig.live->queue().isEmpty()); // withdrawn from the list the user sees
        QCOMPARE(rig.process()->requests("cancel_async_message").size(), 1);
        // The CLI had already taken it: the turn is real and must be drawn.
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", second}, {"state", "started"}});
        QCOMPARE(rig.turns().size(), 2);
        QCOMPARE(rig.turns().last().text, QString("second"));
        QVERIFY(rig.live->running());
    }

    void aWithdrawnQueuedMessageTheCliCancelledLeavesNoTurnAndNoRunningState() {
        Rig rig;
        rig.live->send("first");
        const QString second = rig.live->send("second");
        rig.live->removeQueued(second);
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", second}, {"state", "cancelled"}});
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QCOMPARE(rig.turns().size(), 1);
        QVERIFY(!rig.live->running());
    }

    void aMessageSentWhileHistoryIsStillBeingReadJoinsTheConversationAfterTheHistory() {
        Rig rig;
        rig.live->setHeld(true);
        rig.live->send("new question");
        QCOMPARE(rig.turns().size(), 0); // not drawn ahead of the history
        rig.conversation.applyLine({{"type", "user"}, {"uuid", "h1"}, {"timestamp", "2026-01-01T10:00:00.000Z"},
                                    {"message", QJsonObject{{"role", "user"}, {"content", "old question"}}}});
        rig.conversation.commit();
        rig.live->setHeld(false);
        const QList<Turn> turns = rig.turns();
        QCOMPARE(turns.size(), 2);
        QCOMPARE(turns.first().text, QString("old question"));
        QCOMPARE(turns.last().text, QString("new question"));
        QCOMPARE(turns.last().status, QString("running"));
        QCOMPARE(rig.process()->userTexts(), QStringList({"new question"}));
    }
    void theMessagesOfATurnAreKeptForTryAgainOnlyWhileTheTurnHasFailed() {
        Rig rig;
        QByteArray big(1024, 'x');
        rig.live->send("with a picture", {ClaudeImage{"image/png", big}});
        QCOMPARE(rig.live->retryableTurns(), 1); // running: may still fail
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QCOMPARE(rig.live->retryableTurns(), 0); // done: nothing to try again
        rig.live->send("second");
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"is_error", true}, {"result", "boom"}, {"session_id", "s"}});
        QCOMPARE(rig.live->retryableTurns(), 1); // only the failed one
        rig.live->send("third");
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QCOMPARE(rig.live->retryableTurns(), 0);
    }

    void aStartFailureWhileTheHistoryIsHeldFailsTheNewPromptNotTheLastHistoricalTurn() {
        Rig rig;
        rig.code.setStartFailure("No such file or directory");
        rig.live->setHeld(true);
        rig.live->send("new question");
        QTRY_COMPARE(rig.live->error().value("kind").toString(), QString("missing"));
        QCOMPARE(rig.live->error().value("turnId").toString().isEmpty(), false);
        QVERIFY(!rig.live->running());
        rig.conversation.applyLine({{"type", "user"}, {"uuid", "h1"}, {"timestamp", "2026-01-01T10:00:00.000Z"},
                                    {"message", QJsonObject{{"role", "user"}, {"content", "old question"}}}});
        rig.conversation.commit();
        rig.live->setHeld(false);
        const QList<Turn> turns = rig.turns();
        QCOMPARE(turns.size(), 2);
        QCOMPARE(turns.first().status, QString("done")); // the recorded outcome stays
        QCOMPARE(turns.last().text, QString("new question"));
        QCOMPARE(turns.last().status, QString("failed"));
        QCOMPARE(rig.live->error().value("turnId").toString(), turns.last().id);
        rig.code.setStartFailure({});
        rig.live->retry();
        QCOMPARE(rig.process()->userTexts(), QStringList({"new question"}));
    }

    void aWithdrawnMessageStillCountsAsRunningUntilTheCliResolvesIt() {
        Rig rig;
        rig.live->send("A");
        const QString b = rig.live->send("B");
        rig.process()->setAnswerControl(false);
        rig.live->removeQueued(b);
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QVERIFY(rig.live->running()); // B may still start
        rig.live->send("C");
        QCOMPARE(rig.turns().size(), 1); // C waits its turn: it is not drawn ahead of B
        QCOMPARE(rig.live->queue().size(), 1);
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", b}, {"state", "started"}});
        QCOMPARE(rig.turns().size(), 2);
        QCOMPARE(rig.turns().last().text, QString("B"));
    }
    void successRepliesThatArriveOutOfOrderLeaveTheNewestAcceptedChoiceConfirmed() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        rig.live->setModel("model-b");
        rig.live->setModel("model-c");
        rig.live->setModel("model-d");
        answerNth(rig.process(), "set_model", 1, "");              // C is accepted first ...
        answerNth(rig.process(), "set_model", 0, "");              // ... then B, which must not become the confirmed one
        answerNth(rig.process(), "set_model", 2, "not_found");     // D is refused
        QCOMPARE(rig.live->options().model, QString("model-c"));

        rig.live->setEffort("low");
        rig.live->setEffort("medium");
        rig.live->setEffort("high");
        answerNth(rig.process(), "apply_flag_settings", 1, "");
        answerNth(rig.process(), "apply_flag_settings", 0, "");
        answerNth(rig.process(), "apply_flag_settings", 2, "invalid_effort");
        QCOMPARE(rig.live->effort(), QString("medium"));

        rig.live->setPermissionMode("plan");
        rig.live->setPermissionMode("acceptEdits");
        rig.live->setPermissionMode("default");
        answerNth(rig.process(), "set_permission_mode", 1, "");
        answerNth(rig.process(), "set_permission_mode", 0, "");
        answerNth(rig.process(), "set_permission_mode", 2, "invalid_mode");
        QCOMPARE(rig.live->permissionMode(), QString("acceptEdits"));
    }

    void aLateInitializeAnswerDoesNotTakeOverTheChoicesMadeBeforeIt() {
        Rig rig;
        rig.code.setOnStart([](FakeClaudeProcess *process) { process->setAnswerControl(false); });
        rig.live->send("hi");
        QTRY_VERIFY(rig.process());
        rig.live->setPermissionMode("plan");
        rig.live->setPermissionMode("acceptEdits");
        answerNth(rig.process(), "initialize", 0, "", {{"current_permission_mode", "default"}});
        answerNth(rig.process(), "set_permission_mode", 0, "");               // plan is accepted ...
        answerNth(rig.process(), "set_permission_mode", 1, "invalid_mode");   // ... acceptEdits is not
        QCOMPARE(rig.live->permissionMode(), QString("plan"));
        QCOMPARE(rig.live->options().permissionMode, QString("plan"));
    }

    void aRefusalThatArrivesBeforeTheSuccessOfAnEarlierChoiceKeepsThatChoice() {
        Rig rig;
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->setAnswerControl(false);
        rig.live->setModel("model-b");
        rig.live->setModel("model-c");
        answerNth(rig.process(), "set_model", 1, "not_found"); // C is refused first ...
        answerNth(rig.process(), "set_model", 0, "");          // ... then B is accepted
        QCOMPARE(rig.live->options().model, QString("model-b"));

        rig.live->setEffort("low");
        rig.live->setEffort("high");
        answerNth(rig.process(), "apply_flag_settings", 1, "invalid_effort");
        answerNth(rig.process(), "apply_flag_settings", 0, "");
        QCOMPARE(rig.live->effort(), QString("low"));

        rig.live->setPermissionMode("plan");
        rig.live->setPermissionMode("acceptEdits");
        answerNth(rig.process(), "set_permission_mode", 1, "invalid_mode");
        answerNth(rig.process(), "set_permission_mode", 0, "");
        QCOMPARE(rig.live->permissionMode(), QString("plan"));
        QCOMPARE(rig.live->options().permissionMode, QString("plan"));
    }

    void aRestartWaitingForAWithdrawnMessageRunsWhenTheCancelReplyEmptiesTheQueue() {
        Rig rig;
        rig.live->send("A");
        const QString b = rig.live->send("B");
        rig.process()->setAnswerControl(false);
        rig.live->setModel("model-x");
        answerNth(rig.process(), "set_model", 0, "unsupported_request"); // the running child cannot: restart after the queue
        rig.live->removeQueued(b);
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", rig.process()->userUuids().first()}, {"state", "started"}});
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QVERIFY(!rig.process()->inputClosed()); // B may still start
        answerNth(rig.process(), "cancel_async_message", 0, "", {{"cancelled", true}});
        QVERIFY(rig.process()->inputClosed());
    }

    void aRestartWaitingForAWithdrawnMessageRunsWhenTheCliReportsItCancelled() {
        Rig rig;
        rig.live->send("A");
        const QString b = rig.live->send("B");
        rig.process()->setAnswerControl(false);
        rig.live->setModel("model-x");
        answerNth(rig.process(), "set_model", 0, "unsupported_request");
        rig.live->removeQueued(b);
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", rig.process()->userUuids().first()}, {"state", "started"}});
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QVERIFY(!rig.process()->inputClosed());
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", b}, {"state", "cancelled"}});
        QVERIFY(rig.process()->inputClosed());
    }

    void aFailedPromptStaysDeferredWhenAnotherIsSentSoTheHistoryStillEndsWithItsOwnAnswer() {
        Rig rig;
        rig.code.setStartFailure("No such file or directory");
        rig.live->setHeld(true);
        rig.live->send("A"); // fails to start while the history is being read
        QTRY_COMPARE(rig.live->error().value("kind").toString(), QString("missing"));
        rig.conversation.applyLine({{"type", "user"}, {"uuid", "h1"}, {"timestamp", "2026-01-01T10:00:00.000Z"},
                                    {"message", QJsonObject{{"role", "user"}, {"content", "old question"}}}});
        rig.code.setStartFailure({});
        rig.live->send("B");
        // The answer to the historical question comes after both were sent.
        rig.conversation.applyLine({{"type", "assistant"}, {"timestamp", "2026-01-01T10:00:05.000Z"},
                                    {"message", QJsonObject{{"content", QJsonArray{QJsonObject{{"type", "text"}, {"text", "old answer"}}}}}}});
        rig.conversation.commit();
        rig.live->setHeld(false);
        const QList<Turn> turns = rig.turns();
        QCOMPARE(turns.size(), 3);
        QCOMPARE(turns[0].text, QString("old question"));
        QCOMPARE(turns[0].message, QString("old answer"));
        QCOMPARE(turns[1].text, QString("A"));
        QCOMPARE(turns[1].status, QString("failed"));
        QCOMPARE(turns[1].message, QString());
        QCOMPARE(turns[2].text, QString("B"));
        QVERIFY(rig.live->running());
    }

    void tryAgainWhileTheRefusedChildLeavesWithAPromptAlreadyDeliveredFailsThatTurnAndKeepsItsRetry() {
        Rig rig;
        rig.code.setOnStart([](FakeClaudeProcess *process) {
            process->setControlError("initialize", "invalid_request", "initialize failed");
        });
        rig.live->send("A"); // delivered to the child that is about to refuse `initialize`
        FakeClaudeProcess *first = rig.process();
        QTRY_VERIFY(first->terminated());
        const QString turnA = rig.turns().last().id;
        rig.code.setOnStart({});
        rig.live->start(); // before the child has exited
        first->finish(143);
        QCOMPARE(rig.code.processes().size(), 2);
        QCOMPARE(rig.live->error().value("turnId").toString(), turnA);
        QCOMPARE(rig.turns().last().status, QString("failed"));
        QVERIFY(!rig.live->running());
        rig.live->retry();
        QTRY_COMPARE(rig.process()->userTexts(), QStringList({"A"}));
    }

    void thePicturesOfAMessageAreNotHeldOnceItsTurnHasSucceeded() {
        Rig rig;
        rig.live->send("with a picture", {ClaudeImage{"image/png", QByteArray(1024, 'x')}});
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        rig.live->retry(); // nothing failed: all that is left of the last message is its text
        QCOMPARE(rig.process()->userTexts(), QStringList({"with a picture", "with a picture"}));
        const auto images = rig.process()->userImages();
        QCOMPARE(images.size(), 2);
        QCOMPARE(images[0].size(), 1);
        QCOMPARE(images[1].size(), 0);
    }

    void aWithdrawnMessageTheCliNeverStartedLeavesNothingWhenTheProcessEnds() {
        Rig rig;
        rig.live->send("first");
        const QString second = rig.live->send("second");
        rig.process()->setControlReply("cancel_async_message", {{"cancelled", false}});
        rig.live->removeQueued(second);
        QTest::qWait(30);
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", rig.process()->userUuids().first()}, {"state", "started"}});
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QVERIFY(rig.live->running()); // the CLI may still start it
        rig.process()->finish(0);
        QVERIFY(!rig.live->running());
        QVERIFY(rig.live->error().isEmpty()); // the user withdrew it: its loss is no failure
        QCOMPARE(rig.turns().size(), 1);
        QCOMPARE(rig.turns().last().status, QString("done"));
    }

    void anInitializeAnswerThatComesAfterAnAcceptedModeDoesNotRevertIt() {
        Rig rig;
        rig.code.setOnStart([](FakeClaudeProcess *process) { process->setAnswerControl(false); });
        rig.live->send("hi");
        QTRY_VERIFY(rig.process());
        rig.live->setPermissionMode("plan");
        rig.live->setPermissionMode("acceptEdits");
        answerNth(rig.process(), "set_permission_mode", 0, "");                       // plan is accepted ...
        answerNth(rig.process(), "initialize", 0, "", {{"current_permission_mode", "default"}}); // ... then the launch answer
        QCOMPARE(rig.live->permissionMode(), QString("acceptEdits")); // still the newest choice
        answerNth(rig.process(), "set_permission_mode", 1, "invalid_mode");
        QCOMPARE(rig.live->permissionMode(), QString("plan"));
        QCOMPARE(rig.live->options().permissionMode, QString("plan"));
    }

    void anAcceptedModeStaysWhenTheInitializeAnswerComesLast() {
        Rig rig;
        rig.code.setOnStart([](FakeClaudeProcess *process) { process->setAnswerControl(false); });
        rig.live->send("hi");
        QTRY_VERIFY(rig.process());
        rig.live->setPermissionMode("acceptEdits");
        answerNth(rig.process(), "set_permission_mode", 0, "");
        answerNth(rig.process(), "initialize", 0, "", {{"current_permission_mode", "default"}});
        QCOMPARE(rig.live->permissionMode(), QString("acceptEdits"));
        QCOMPARE(rig.live->options().permissionMode, QString("acceptEdits"));
    }

    void aPromptQueuedBehindAFailedDeferredOneIsKeptAsAFailedTurnAndSentAgainWithIt() {
        Rig rig;
        rig.code.setStartFailure("No such file or directory");
        rig.live->setHeld(true);
        rig.live->send("A");
        rig.live->send("B"); // queued behind A
        QTRY_COMPARE(rig.live->error().value("kind").toString(), QString("missing"));
        rig.live->setHeld(false);
        QList<Turn> turns = rig.turns();
        QCOMPARE(turns.size(), 2);
        QCOMPARE(turns[0].text, QString("A"));
        QCOMPARE(turns[0].status, QString("failed"));
        QCOMPARE(turns[1].text, QString("B"));
        QCOMPARE(turns[1].status, QString("failed"));
        QCOMPARE(rig.live->error().value("turnId").toString(), turns[0].id);
        QVERIFY(!rig.live->running());
        rig.code.setStartFailure({});
        rig.live->retry();
        QTRY_COMPARE(rig.process()->userTexts(), QStringList({"A", "B"}));
    }

    void aPromptSentWhileTheRefusedChildLeavesIsKeptAsAFailedTurnAndSentAgainWithTheFirst() {
        Rig rig;
        rig.code.setOnStart([](FakeClaudeProcess *process) {
            process->setControlError("initialize", "invalid_request", "initialize failed");
        });
        rig.live->send("A");
        FakeClaudeProcess *first = rig.process();
        QTRY_VERIFY(first->terminated());
        rig.code.setOnStart({});
        rig.live->start();      // Try again, before the child has exited
        rig.live->send("B");
        first->finish(143);
        const QList<Turn> turns = rig.turns();
        QCOMPARE(turns.size(), 2);
        QCOMPARE(turns[0].status, QString("failed"));
        QCOMPARE(turns[1].text, QString("B"));
        QCOMPARE(turns[1].status, QString("failed"));
        QVERIFY(!rig.live->running());
        rig.live->retry();
        QTRY_COMPARE(rig.process()->userTexts(), QStringList({"A", "B"}));
    }

    void aPromptQueuedWhenTheProcessEndsAfterTheTurnWasDoneFailsOnlyThatPrompt() {
        Rig rig;
        rig.live->send("A");
        rig.live->send("B");
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", rig.process()->userUuids().first()}, {"state", "started"}});
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        rig.process()->finish(1); // before B started
        const QList<Turn> turns = rig.turns();
        QCOMPARE(turns.size(), 2);
        QCOMPARE(turns[0].status, QString("done")); // what finished stays finished
        QCOMPARE(turns[1].text, QString("B"));
        QCOMPARE(turns[1].status, QString("failed"));
        QCOMPARE(rig.live->error().value("turnId").toString(), turns[1].id);
        rig.live->retry();
        QTRY_COMPARE(rig.process()->userTexts(), QStringList({"B"}));
    }

    void aFailedTurnKeepsItsTryAgainWhenAQueuedPromptNeverStarts() {
        Rig rig;
        rig.live->send("A");
        rig.live->send("B");
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", rig.process()->userUuids().first()}, {"state", "started"}});
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"is_error", true}, {"result", "boom"}, {"session_id", "s"}});
        const QString turnA = rig.live->error().value("turnId").toString();
        QVERIFY(!turnA.isEmpty());
        rig.process()->finish(1); // before B started
        const QList<Turn> turns = rig.turns();
        QCOMPARE(turns.size(), 2);
        QCOMPARE(turns[1].text, QString("B"));
        QCOMPARE(turns[1].status, QString("failed"));
        QCOMPARE(rig.live->error().value("turnId").toString(), turnA); // A is still what "try again" sends
        rig.live->retry();
        QTRY_COMPARE(rig.process()->userTexts(), QStringList({"A", "B"}));
    }

    void theModelADefaultChoiceResolvedToSurvivesARefusedNewerChoice() {
        Rig rig;
        rig.live->setModel("alpha"); // no child yet: the launch model
        QSignalSpy initialized(rig.live.get(), &ClaudeLiveSession::initialized);
        rig.live->send("hi");
        QTRY_COMPARE(initialized.count(), 1);
        rig.process()->emitLine({{"type", "system"}, {"subtype", "init"}, {"session_id", "s"}, {"model", "claude-alpha-resolved"}});
        rig.process()->setAnswerControl(false);
        rig.live->setModel("default");
        rig.live->setModel("beta");
        answerNth(rig.process(), "set_model", 0, "", {{"model", "claude-default-resolved"}}); // superseded, but the child runs it
        answerNth(rig.process(), "set_model", 1, "not_found");
        QCOMPARE(rig.live->options().model, QString());
        QCOMPARE(rig.live->modelValue(), QString("claude-default-resolved"));
    }

    void aWorktreeSessionIsNotRelaunchedInTheMainCheckoutBeforeItsFolderIsKnown() {
        FakeClaudeCode code;
        ClaudeConversation conversation;
        ClaudeStartOptions options;
        options.cwd = "/repos/proj";
        options.useWorktree = true;
        options.worktree = "feat-x";
        ClaudeLiveSession live(&code, &conversation, options);
        QSignalSpy initialized(&live, &ClaudeLiveSession::initialized);
        live.send("first");
        QTRY_COMPARE(initialized.count(), 1); // the child answered: the worktree is made, its folder not heard yet
        QVERIFY(code.last()->options().useWorktree);
        code.last()->finish(0);
        live.send("again");
        QCOMPARE(code.processes().size(), 1); // nothing runs in /repos/proj
        QCOMPARE(live.error().value("kind").toString(), QString("worktree"));
        QVERIFY(!live.running());
        // Once the folder is known the session goes on in it, without making another worktree.
        conversation.applyLine({{"type", "system"}, {"subtype", "init"}, {"cwd", "/repos/proj/.worktrees/feat-x"}});
        live.retry();
        QCOMPARE(code.processes().size(), 2);
        QCOMPARE(code.last()->options().cwd, QString("/repos/proj/.worktrees/feat-x"));
        QVERIFY(!code.last()->options().useWorktree);
    }

    void tryAgainWhileTheRefusedChildIsStillLeavingStartsTheNewOneWhenItHasGone() {
        Rig rig;
        rig.code.setOnStart([](FakeClaudeProcess *process) {
            process->setControlError("initialize", "invalid_request", "initialize failed");
        });
        rig.live->prepare();
        FakeClaudeProcess *first = rig.process();
        QTRY_VERIFY(first->terminated());
        rig.code.setOnStart({});
        rig.live->start(); // before the child has exited
        QCOMPARE(rig.code.processes().size(), 1);
        QCOMPARE(rig.live->state(), QString("starting"));
        QVERIFY(rig.live->error().isEmpty());
        first->finish(143);
        QCOMPARE(rig.code.processes().size(), 2);
        QTRY_COMPARE(rig.live->state(), QString("idle"));
        QVERIFY(rig.live->error().isEmpty());
    }

    void aCancelReplyThatSaysNotCancelledKeepsThePromptForTheStartedEvent() {
        Rig rig;
        rig.process(); // none yet
        rig.live->send("first");
        const QString second = rig.live->send("second");
        rig.process()->setControlReply("cancel_async_message", {{"cancelled", false}}); // already dequeued
        rig.live->removeQueued(second);
        QTest::qWait(30); // the reply
        QVERIFY(rig.live->queue().isEmpty());
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        rig.process()->emitLine({{"type", "command_lifecycle"}, {"command_uuid", second}, {"state", "started"}});
        QCOMPARE(rig.turns().size(), 2);
        QCOMPARE(rig.turns().last().text, QString("second"));
    }

    void aCancelReplyThatSaysCancelledDropsThePromptAtOnce() {
        Rig rig;
        rig.live->send("first");
        const QString second = rig.live->send("second");
        rig.process()->setControlReply("cancel_async_message", {{"cancelled", true}});
        rig.live->removeQueued(second);
        QTest::qWait(30);
        rig.process()->emitLine({{"type", "result"}, {"subtype", "success"}, {"result", "ok"}, {"session_id", "s"}});
        QVERIFY(!rig.live->running());
        QCOMPARE(rig.turns().size(), 1);
    }
};

QTEST_GUILESS_MAIN(ClaudeLiveTests)
#include "claudelive_tests.moc"

#include <QJsonArray>
#include <QJsonDocument>
#include <QTemporaryDir>
#include <QSignalSpy>
#include <QtTest>

#include "claudelive.h"
#include "claudestream.h"
#include "fakeclaudecode.h"
#include "processclaudecode.h"

namespace {

const QString kId = "5a1e0277-0277-4277-8277-000000000277";

// A new session (Ctrl+O) on the fake client: a process that has no message to answer.
struct Rig {
    FakeClaudeCode code;
    ClaudeConversation conversation;
    std::unique_ptr<ClaudeLiveSession> live;

    explicit Rig(bool worktree, bool silent = true) {
        ClaudeStartOptions options;
        options.cwd = "/home/user/repo";
        options.sessionId = kId;
        options.name = "Fix the parser";
        options.useWorktree = worktree;
        options.worktree = worktree ? "fix-the-parser" : QString();
        if (silent)
            // The repository's WorktreeCreate hook is running: nothing is said, nothing is answered.
            code.setOnStart([](FakeClaudeProcess *process) { process->setAnswerControl(false); });
        live = std::make_unique<ClaudeLiveSession>(&code, &conversation, options);
    }
    FakeClaudeProcess *process() const { return code.last(); }
};

QJsonObject readLog(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
}

} // namespace

// The process of a session started from Ctrl+O, before any message (ticket 277).
class ClaudeStartTests : public QObject {
    Q_OBJECT

private slots:
    void aNewSessionStartsItsProcessAtOnceWithItsIdNameAndFolderAndNoResume() {
        Rig rig(false, false);
        rig.live->start();
        QCOMPARE(rig.code.processes().size(), 1);
        const ClaudeStartOptions &o = rig.process()->options();
        QCOMPARE(o.cwd, QString("/home/user/repo"));
        QCOMPARE(o.sessionId, kId);
        QCOMPARE(o.name, QString("Fix the parser"));
        QVERIFY(o.resumeId.isEmpty());
        QVERIFY(!o.useWorktree);
        QVERIFY(!rig.live->creatingWorktree());
        QCOMPARE(rig.live->sessionId(), kId);
        QVERIFY(rig.process()->userTexts().isEmpty()); // no message was typed
    }

    void aWorktreeStartIsCreatingTheWorktreeWhileTheProcessIsSilentAndNotWhenItAnswers() {
        Rig rig(true);
        QSignalSpy changed(rig.live.get(), &ClaudeLiveSession::changed);
        rig.live->start();
        QVERIFY(rig.process()->options().useWorktree);
        QCOMPARE(rig.process()->options().worktree, QString("fix-the-parser"));
        QVERIFY(rig.live->creatingWorktree());
        QVERIFY(rig.live->alive());
        QCOMPARE(rig.live->state(), QString("starting"));
        QVERIFY(!rig.live->worktreeDone());
        QVERIFY(rig.live->error().isEmpty());
        // The hook ends and the program speaks.
        rig.process()->emitLine({{"type", "system"}, {"subtype", "session_state_changed"}, {"state", "idle"}});
        QVERIFY(!rig.live->creatingWorktree());
        QVERIFY(rig.live->worktreeDone());
        QVERIFY(changed.count() > 0);
    }

    void theElapsedClockIsKeptByTheSessionAndStopsWhenTheWorktreeIsDone() {
        Rig rig(true);
        QSignalSpy ticks(rig.live.get(), &ClaudeLiveSession::elapsedChanged);
        QCOMPARE(rig.live->elapsedSeconds(), 0);
        rig.live->start();
        QCOMPARE(rig.live->elapsedSeconds(), 0);
        QTRY_VERIFY_WITH_TIMEOUT(ticks.count() >= 1, 3000);
        QVERIFY(rig.live->elapsedSeconds() >= 1);
        // The hook ends: the clock is over and nothing ticks any more.
        rig.process()->emitLine({{"type", "system"}, {"subtype", "session_state_changed"}, {"state", "idle"}});
        QCOMPARE(rig.live->elapsedSeconds(), 0);
        const int after = ticks.count();
        QTest::qWait(1300);
        QCOMPARE(ticks.count(), after);
    }

    void aSessionWithoutAWorktreeHasNoClock() {
        Rig rig(false);
        rig.live->start();
        QTest::qWait(1200);
        QCOMPARE(rig.live->elapsedSeconds(), 0);
    }

    void aStartThatNamesNoModeAsksForTheDefaultOneSoTheUsersSettingsCannotChooseBypass() {
        Rig rig(false);
        rig.live->start();
        QCOMPARE(rig.process()->options().permissionMode, QString("default"));
        QCOMPARE(rig.live->permissionMode(), QString("default"));
    }

    void aSilenceShorterThanTheTimeoutIsNotAFailureButALongerOneIs() {
        Rig rig(true);
        rig.live->setWorktreeTimeout(150);
        rig.live->start();
        QTest::qWait(60);
        QVERIFY(rig.live->creatingWorktree());
        QVERIFY(rig.live->error().isEmpty());
        QTRY_COMPARE(rig.live->error().value("kind").toString(), QString("worktreeTimeout"));
        QVERIFY(rig.process()->terminated());
        QVERIFY(rig.live->error().value("retryable").toBool());
    }

    void theDefaultWaitIsAtLeastTheFifteenMinutesOfTheHook() {
        QVERIFY(ClaudeLiveSession::kWorktreeStartupMs >= 15 * 60 * 1000);
    }

    void aHookThatFailsEndsTheProcessAndTheErrorCarriesItsWords() {
        Rig rig(true);
        rig.live->start();
        rig.process()->emitStderr("Falha ao preparar a worktree 'fix-the-parser'\n");
        rig.process()->finish(1);
        QCOMPARE(rig.live->error().value("kind").toString(), QString("worktree"));
        QVERIFY(rig.live->error().value("detail").toString().contains("Falha ao preparar"));
        QVERIFY(rig.live->error().value("turnId").toString().isEmpty());
        QVERIFY(!rig.live->creatingWorktree());
        QCOMPARE(rig.live->state(), QString("ended"));
    }

    void aProgramThatCannotStartIsMissingNotAWorktreeFailure() {
        Rig rig(false, false);
        rig.code.setStartFailure("claude: not found");
        rig.live->start();
        QTRY_COMPARE(rig.live->error().value("kind").toString(), QString("missing"));
    }

    void startingAgainAfterAFailureMakesAFreshProcessAndClearsTheError() {
        Rig rig(true);
        rig.live->start();
        rig.process()->finish(1);
        QVERIFY(!rig.live->error().isEmpty());
        rig.live->start();
        QCOMPARE(rig.code.processes().size(), 2);
        QVERIFY(rig.live->error().isEmpty());
        QVERIFY(rig.live->creatingWorktree());
    }

    void aRestartAfterTheWorktreeWasMadeWorksInItAndDoesNotAskForAnotherOne() {
        Rig rig(true, false);
        rig.live->start();
        QTRY_VERIFY(rig.live->worktreeDone()); // `initialize` was answered
        rig.live->adoptFolder("/home/user/repo/.claude/worktrees/fix-the-parser");
        rig.process()->finish(0);
        rig.live->send("go on");
        QCOMPARE(rig.code.processes().size(), 2);
        const ClaudeStartOptions &o = rig.process()->options();
        QVERIFY(!o.useWorktree);
        QVERIFY(o.worktree.isEmpty());
        QCOMPARE(o.cwd, QString("/home/user/repo/.claude/worktrees/fix-the-parser"));
        QCOMPARE(o.sessionId, kId);
    }

    void aRestartBeforeTheWorktreeExistsAsksForItAgain() {
        Rig rig(true);
        rig.live->start();
        rig.process()->finish(1);
        rig.live->adoptFolder("/elsewhere"); // too early: ignored
        rig.live->start();
        QVERIFY(rig.process()->options().useWorktree);
        QCOMPARE(rig.process()->options().cwd, QString("/home/user/repo"));
    }

    // ---- The real implementation, against the fake executable ----
    void theRealClientStartsANewSessionInTheFolderWithItsIdTheNameAndNoResume() {
        QTemporaryDir dir;
        const QString log = dir.filePath("log.json");
        qputenv("CANDEIA_CLAUDE", FAKE_CLAUDE_EXECUTABLE().toUtf8());
        qputenv("FAKE_CLAUDE_LOG", log.toUtf8());
        {
            ProcessClaudeCode code;
            ClaudeStartOptions o;
            o.cwd = dir.path();
            o.sessionId = kId;
            o.name = "Fix the parser";
            ClaudeProcess *process = code.start(o);
            QJsonObject record;
            QTRY_VERIFY_WITH_TIMEOUT((record = readLog(log)).contains("argv"), 10000);
            QStringList argv;
            for (const QJsonValue &v : record.value("argv").toArray())
                argv << v.toString();
            QCOMPARE(QDir(record.value("cwd").toString()).canonicalPath(), QDir(dir.path()).canonicalPath());
            QVERIFY(argv.contains("--session-id"));
            QCOMPARE(argv.at(argv.indexOf("--session-id") + 1), kId);
            QCOMPARE(argv.at(argv.indexOf("-n") + 1), QString("Fix the parser"));
            QVERIFY(!argv.contains("--resume"));
            QVERIFY(!argv.contains("-w"));
            QVERIFY(!argv.contains("--worktree"));
            process->closeInput();
            QSignalSpy finished(process, &ClaudeProcess::finished);
            QTRY_VERIFY_WITH_TIMEOUT(finished.count() == 1 || process->hasFinished(), 10000);
        }
        qunsetenv("FAKE_CLAUDE_LOG");
        qunsetenv("CANDEIA_CLAUDE");
    }

    void theRealClientAsksForAWorktreeWithItsNameAsTheLastArgumentsAndStaysSilentWhileTheHookRuns() {
        QTemporaryDir dir;
        const QString log = dir.filePath("log.json");
        qputenv("CANDEIA_CLAUDE", FAKE_CLAUDE_EXECUTABLE().toUtf8());
        qputenv("FAKE_CLAUDE_LOG", log.toUtf8());
        qputenv("FAKE_CLAUDE_START_DELAY", "1.2");
        {
            ProcessClaudeCode code;
            ClaudeStartOptions o;
            o.cwd = dir.path();
            o.sessionId = kId;
            o.name = "Fix the parser";
            o.useWorktree = true;
            o.worktree = "fix-the-parser";
            o.extraArgs = {"--model", "claude-haiku-5-5"};
            ClaudeProcess *process = code.start(o);
            QElapsedTimer timer;
            timer.start();
            QJsonObject record;
            QTRY_VERIFY_WITH_TIMEOUT((record = readLog(log)).contains("argv"), 10000);
            QStringList argv;
            for (const QJsonValue &v : record.value("argv").toArray())
                argv << v.toString();
            QCOMPARE(argv.mid(argv.size() - 2), QStringList({"-w", "fix-the-parser"}));
            QVERIFY(!argv.contains("--resume"));
            // The program is up (it has a pid) but says nothing, and does not answer, for the whole hook.
            QVERIFY(process->alive());
            QVERIFY(process->pid() > 0);
            ClaudeControlReply got;
            bool answered = false;
            QSignalSpy lines(process, &ClaudeProcess::line);
            process->request("initialize", {}, [&](const ClaudeControlReply &r) { got = r; answered = true; });
            QTest::qWait(500);
            QVERIFY(!answered);
            QVERIFY(lines.isEmpty());
            QVERIFY(process->alive());
            // Then the hook is done and the request is answered.
            QTRY_VERIFY_WITH_TIMEOUT(answered, 10000);
            QVERIFY(got.ok);
            QVERIFY(timer.elapsed() >= 1000);
            process->closeInput();
            QSignalSpy finished(process, &ClaudeProcess::finished);
            QTRY_VERIFY_WITH_TIMEOUT(finished.count() == 1 || process->hasFinished(), 10000);
        }
        qunsetenv("FAKE_CLAUDE_START_DELAY");
        qunsetenv("FAKE_CLAUDE_LOG");
        qunsetenv("CANDEIA_CLAUDE");
    }

    void aBareWorktreeRequestLeavesTheNameToClaudeCode() {
        ClaudeStartOptions o;
        o.cwd = "/x";
        o.useWorktree = true;
        const QStringList args = claudeArguments(o);
        QCOMPARE(args.last(), QString("-w"));
    }
};

QTEST_GUILESS_MAIN(ClaudeStartTests)
#include "claudestart_tests.moc"

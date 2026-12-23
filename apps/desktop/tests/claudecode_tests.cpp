#include <QDir>
#include <QJsonArray>
#include <QJsonDocument>
#include <QScopeGuard>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "claudestream.h"
#include "fakeclaudecode.h"
#include "processclaudecode.h"

// The Claude Code client (ticket 272): the arguments and environment of a process,
// the protocol layer shared by every implementation (checked on the fake), and the
// real implementation against a fake executable.
class ClaudeCodeTests : public QObject {
    Q_OBJECT

    static QJsonObject readLog(const QString &path) {
        QFile file(path);
        return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
    }

private slots:
    // ---- Arguments and environment ----

    void aNewSessionAlwaysStreamsJsonAndRoutesPermissionPromptsToTheHost() {
        const QStringList args = claudeArguments({});
        QVERIFY(args.contains("-p"));
        QCOMPARE(args.at(args.indexOf("--input-format") + 1), QString("stream-json"));
        QCOMPARE(args.at(args.indexOf("--output-format") + 1), QString("stream-json"));
        QVERIFY(args.contains("--include-partial-messages"));
        QCOMPARE(args.at(args.indexOf("--permission-prompt-tool") + 1), QString("stdio"));
        QCOMPARE(args.at(args.indexOf("--thinking-display") + 1), QString("summarized"));
        QVERIFY(!args.contains("--resume"));
    }

    void resumingKeepsTheIdAndForkingNeedsTheNewId() {
        ClaudeStartOptions resume;
        resume.resumeId = "aaa";
        const QStringList plain = claudeArguments(resume);
        QCOMPARE(plain.at(plain.indexOf("--resume") + 1), QString("aaa"));
        QVERIFY(!plain.contains("--fork-session"));
        QVERIFY(!plain.contains("--session-id"));

        ClaudeStartOptions fork = resume;
        fork.fork = true;
        fork.sessionId = "bbb";
        const QStringList forked = claudeArguments(fork);
        QCOMPARE(forked.at(forked.indexOf("--resume") + 1), QString("aaa"));
        QVERIFY(forked.contains("--fork-session"));
        QCOMPARE(forked.at(forked.indexOf("--session-id") + 1), QString("bbb"));
    }

    void everyOptionalOptionBecomesItsFlagAndTheWorktreeComesLast() {
        ClaudeStartOptions o;
        o.name = "A name";
        o.model = "sonnet";
        o.effort = "low";
        o.permissionMode = "plan";
        o.useWorktree = true;
        o.worktree = "wt";
        o.extraArgs = {"--forward-subagent-text"};
        const QStringList args = claudeArguments(o);
        QCOMPARE(args.at(args.indexOf("-n") + 1), QString("A name"));
        QCOMPARE(args.at(args.indexOf("--model") + 1), QString("sonnet"));
        QCOMPARE(args.at(args.indexOf("--effort") + 1), QString("low"));
        QCOMPARE(args.at(args.indexOf("--permission-mode") + 1), QString("plan"));
        QVERIFY(args.contains("--forward-subagent-text"));
        QCOMPARE(args.mid(args.size() - 2), QStringList({"-w", "wt"}));
    }

    void theDefaultPermissionModeIsSpelledManualOnTheCommandLine() {
        // `set_permission_mode` says `default`, but `--permission-mode default` is refused by the CLI.
        ClaudeStartOptions o;
        o.permissionMode = "default";
        const QStringList args = claudeArguments(o);
        QCOMPARE(args.at(args.indexOf("--permission-mode") + 1), QString("manual"));
        o.permissionMode = "acceptEdits";
        const QStringList edits = claudeArguments(o);
        QCOMPARE(edits.at(edits.indexOf("--permission-mode") + 1), QString("acceptEdits"));
        QVERIFY(!claudeArguments(ClaudeStartOptions()).contains("--permission-mode"));
    }

    // The same rule as the server (packages/claude-code): only what `claude` needs to run, find its
    // login and reach the network. test/arquitetura holds the two lists equal.
    void theEnvironmentHasOnlyWhatIsOnTheList() {
        const QStringList passes{"PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "COLORTERM", "LANG", "LANGUAGE",
                                 "TZ", "TMPDIR", "CLAUDE_CONFIG_DIR", "SSH_AUTH_SOCK", "HTTPS_PROXY", "https_proxy",
                                 "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "LC_ALL", "LC_TIME",
                                 "XDG_CONFIG_HOME"};
        const QStringList stays{"XDG_RUNTIME_DIR", "GH_TOKEN", "STRIPE_SECRET_KEY", "AWS_SECRET_ACCESS_KEY", "BRAID_OWNER_ACCESS_KEY",
                                "NODE_OPTIONS", "DBUS_SESSION_BUS_ADDRESS", "DISPLAY", "WAYLAND_DISPLAY",
                                "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT",
                                "CLAUDE_CODE_MESSAGING_SOCKET", "CANDEIA_URL", "PATHX", "MY_LC_ALL",
                                "A_KEY_NOBODY_THOUGHT_OF"};
        QProcessEnvironment inherited;
        for (const QString &name : passes + stays)
            inherited.insert(name, "value of " + name);
        ClaudeStartOptions o;
        o.extraEnv.insert("CANDEIA_X", "1");
        const QProcessEnvironment env = claudeEnvironment(inherited, o);
        for (const QString &name : passes)
            QCOMPARE(env.value(name), "value of " + name);
        for (const QString &name : stays)
            QVERIFY2(!env.contains(name), qPrintable(name));
        // What the app itself sets.
        QCOMPARE(env.value("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"), QString("1"));
        QCOMPARE(env.value("CANDEIA_X"), QString("1"));
    }

    // ---- The protocol layer, on the fake ----

    void aControlRequestIsAnsweredToItsCallbackByItsId() {
        FakeClaudeCode code;
        auto *process = static_cast<FakeClaudeProcess *>(code.start({}));
        process->setControlReply("get_context_usage", {{"percentage", 12}});
        ClaudeControlReply got;
        bool done = false;
        process->request("get_context_usage", {{"detail", "summary"}}, [&](const ClaudeControlReply &r) {
            got = r;
            done = true;
        });
        const QJsonObject sent = process->requests("get_context_usage").first();
        QCOMPARE(sent.value("detail").toString(), QString("summary"));
        QTRY_VERIFY(done);
        QVERIFY(got.ok);
        QCOMPARE(got.response.value("percentage").toInt(), 12);
    }

    void aControlErrorCarriesItsCode() {
        FakeClaudeCode code;
        auto *process = static_cast<FakeClaudeProcess *>(code.start({}));
        process->setControlError("set_model", "not_found", "no such model");
        ClaudeControlReply got;
        process->request("set_model", {{"model", "x"}}, [&](const ClaudeControlReply &r) { got = r; });
        QTRY_VERIFY(!got.errorCode.isEmpty());
        QVERIFY(!got.ok);
        QCOMPARE(got.errorCode, QString("not_found"));
        QCOMPARE(got.error, QString("no such model"));
    }

    void requestsThatAreStillPendingFailWhenTheProcessEnds() {
        FakeClaudeCode code;
        auto *process = static_cast<FakeClaudeProcess *>(code.start({}));
        process->setAnswerControl(false);
        ClaudeControlReply got;
        process->request("interrupt", {}, [&](const ClaudeControlReply &r) { got = r; });
        process->finish(1);
        QCOMPARE(got.errorCode, QString("process_exited"));
    }

    void whatTheCliAsksTheHostArrivesWithItsIdAndIsAnsweredByIt() {
        FakeClaudeCode code;
        auto *process = static_cast<FakeClaudeProcess *>(code.start({}));
        QSignalSpy asked(process, &ClaudeProcess::controlRequest);
        const QString id = process->askHost({{"subtype", "can_use_tool"}, {"tool_name", "Write"}});
        QCOMPARE(asked.count(), 1);
        QCOMPARE(asked.first().at(0).toString(), id);
        QCOMPARE(asked.first().at(1).toJsonObject().value("tool_name").toString(), QString("Write"));
        process->respond(id, {{"behavior", "allow"}});
        const QJsonObject answer = process->responseTo(id);
        QCOMPARE(answer.value("subtype").toString(), QString("success"));
        QCOMPARE(answer.value("response").toObject().value("behavior").toString(), QString("allow"));
        process->respondError(id, "no");
        QSignalSpy cancelled(process, &ClaudeProcess::controlCancelled);
        process->emitLine({{"type", "control_cancel_request"}, {"request_id", id}});
        QCOMPARE(cancelled.count(), 1);
    }

    void everyOtherStdoutLineIsDeliveredWholeAndHalfLinesWait() {
        FakeClaudeCode code;
        auto *process = static_cast<FakeClaudeProcess *>(code.start({}));
        QSignalSpy lines(process, &ClaudeProcess::line);
        process->emitBytes("{\"type\":\"system\",\"subtype\":\"in");
        QCOMPARE(lines.count(), 0);
        process->emitBytes("it\"}\nnot json\n{\"type\":\"result\"}\n");
        QCOMPARE(lines.count(), 2);
        QCOMPARE(lines.at(0).at(0).toJsonObject().value("subtype").toString(), QString("init"));
        QCOMPARE(lines.at(1).at(0).toJsonObject().value("type").toString(), QString("result"));
    }

    void aUserMessageCarriesItsUuidAndAnImageBlockGoesThroughUntouched() {
        FakeClaudeCode code;
        auto *process = static_cast<FakeClaudeProcess *>(code.start({}));
        const QString uuid = process->sendUser("hello");
        QCOMPARE(process->userUuids(), QStringList({uuid}));
        QCOMPARE(process->userTexts(), QStringList({"hello"}));
        const QJsonArray blocks{QJsonObject{{"type", "image"}, {"source", QJsonObject{{"type", "base64"}}}},
                                QJsonObject{{"type", "text"}, {"text", "what is this"}}};
        process->sendUser(blocks, "u-2");
        QCOMPARE(process->userTexts().last(), QString("what is this"));
        QCOMPARE(process->sent().last().value("message").toObject().value("content").toArray().first().toObject().value("type").toString(),
                 QString("image"));
    }

    void aRecordedTurnPlaysAfterTheMessageWithItsLifecycleOnTheMessagesUuid() {
        FakeClaudeCode code;
        code.setAnswer(CLAUDE_STREAM("a_plain_text"));
        auto *process = static_cast<FakeClaudeProcess *>(code.start({}));
        QSignalSpy lines(process, &ClaudeProcess::line);
        const QString uuid = process->sendUser("ping");
        QTRY_VERIFY(!lines.isEmpty() && lines.last().at(0).toJsonObject().value("state").toString() == "completed");
        QStringList lifecycle;
        QString resultText;
        for (const auto &args : lines) {
            const QJsonObject line = args.at(0).toJsonObject();
            if (line.value("type").toString() == "command_lifecycle")
                lifecycle << line.value("state").toString() + ":" + (line.value("command_uuid").toString() == uuid ? "mine" : "other");
            if (line.value("type").toString() == "result")
                resultText = line.value("result").toString();
        }
        // (the recording has the second message queue before the first completes)
        QCOMPARE(lifecycle, QStringList({"queued:mine", "started:mine", "queued:other", "completed:mine"}));
        QCOMPARE(resultText, QString("pong"));
        QVERIFY(!process->played()); // the second turn waits for the second message
    }

    // ---- The real implementation, against a fake executable ----

    void theRealClientStartsTheProgramInTheFolderWithTheArgumentsAndACleanEnvironment() {
        QTemporaryDir dir;
        const QString log = dir.filePath("log.json");
        qputenv("CANDEIA_CLAUDE", fakeClaudeWith(dir.path(), {{"FAKE_CLAUDE_LOG", log}}).toUtf8());
        qputenv("CLAUDE_CODE_ENTRYPOINT", "claude-desktop"); // as when started from a Claude session
        qputenv("ANTHROPIC_BASE_URL", "http://elsewhere");
        qputenv("GH_TOKEN", "not-a-token");
        {
            ProcessClaudeCode code;
            ClaudeStartOptions o;
            o.cwd = dir.path();
            o.resumeId = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";
            o.fork = true;
            o.sessionId = "164654fb-4f7f-449f-bb25-9345b2d60dd9";
            ClaudeProcess *process = code.start(o);
            QSignalSpy started(process, &ClaudeProcess::started);
            QTRY_COMPARE(started.count(), 1);
            QVERIFY(process->pid() > 0);
            QCOMPARE(started.first().first().toLongLong(), process->pid());
            QTRY_VERIFY(QFile::exists(log));
            QJsonObject record;
            QTRY_VERIFY((record = readLog(log)).contains("argv"));
            QStringList argv;
            for (const QJsonValue &v : record.value("argv").toArray())
                argv << v.toString();
            QCOMPARE(argv, claudeArguments(o));
            QCOMPARE(QDir(record.value("cwd").toString()).canonicalPath(), QDir(dir.path()).canonicalPath());
            // Nothing of the caller's CLAUDE_* / ANTHROPIC_* came through, only what the app sets.
            QCOMPARE(record.value("env").toArray(), QJsonArray({"CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"}));
            QVERIFY(record.value("names").toArray().contains("PATH"));
            QVERIFY(!record.value("names").toArray().contains("GH_TOKEN"));
            QCOMPARE(record.value("emit_state").toString(), QString("1"));
            QSignalSpy finished(process, &ClaudeProcess::finished);
            process->closeInput();
            QTRY_COMPARE(finished.count(), 1);
            QCOMPARE(finished.first().first().toInt(), 0);
        }
        qunsetenv("CLAUDE_CODE_ENTRYPOINT");
        qunsetenv("ANTHROPIC_BASE_URL");
        qunsetenv("GH_TOKEN");
        qunsetenv("CANDEIA_CLAUDE");
    }

    void messagesWrittenBeforeTheProgramIsUpAreDeliveredOnceItIs() {
        QTemporaryDir dir;
        qputenv("CANDEIA_CLAUDE",
                fakeClaudeWith(dir.path(), {{"FAKE_CLAUDE_FIXTURE", CLAUDE_STREAM("a_plain_text")}}).toUtf8());
        ProcessClaudeCode code;
        ClaudeStartOptions o;
        o.cwd = dir.path();
        ClaudeProcess *process = code.start(o);
        QSignalSpy lines(process, &ClaudeProcess::line);
        ClaudeControlReply got;
        process->request("initialize", {}, [&](const ClaudeControlReply &r) { got = r; });
        process->sendUser("ping");
        QTRY_VERIFY_WITH_TIMEOUT(got.ok, 10000);
        bool result = false;
        QTRY_VERIFY_WITH_TIMEOUT(
            [&] {
                for (const auto &args : lines)
                    if (args.at(0).toJsonObject().value("type").toString() == "result")
                        result = args.at(0).toJsonObject().value("result").toString() == "pong";
                return result;
            }(),
            10000);
        QSignalSpy finished(process, &ClaudeProcess::finished);
        process->closeInput();
        QTRY_COMPARE(finished.count(), 1);
        qunsetenv("CANDEIA_CLAUDE");
    }

    void aProgramThatExitsAtOnceReportsItsExitCodeAndStderr() {
        QTemporaryDir dir;
        qputenv("CANDEIA_CLAUDE", fakeClaudeWith(dir.path(), {{"FAKE_CLAUDE_EXIT", "1"},
                                                              {"FAKE_CLAUDE_STDERR", "error: bad argument"}})
                                      .toUtf8());
        ProcessClaudeCode code;
        ClaudeStartOptions o;
        o.cwd = dir.path();
        ClaudeProcess *process = code.start(o);
        QSignalSpy finished(process, &ClaudeProcess::finished);
        QString stderrText;
        connect(process, &ClaudeProcess::stderrText, this, [&](const QString &t) { stderrText += t; });
        QTRY_COMPARE_WITH_TIMEOUT(finished.count(), 1, 10000);
        QCOMPARE(finished.first().first().toInt(), 1);
        QVERIFY(!process->startFailed());
        QVERIFY(stderrText.contains("bad argument"));
        qunsetenv("CANDEIA_CLAUDE");
    }

    void aProgramThatIsNotThereIsAStartFailureNotACrash() {
        qputenv("CANDEIA_CLAUDE", "/nonexistent/claude");
        ProcessClaudeCode code;
        ClaudeProcess *process = code.start({});
        QSignalSpy finished(process, &ClaudeProcess::finished);
        QTRY_COMPARE(finished.count(), 1);
        QCOMPARE(finished.first().first().toInt(), -1);
        QVERIFY(!finished.first().at(1).toString().isEmpty());
        QVERIFY(process->startFailed());
        qunsetenv("CANDEIA_CLAUDE");
    }

    void theSetupCheckTellsMissingFromSignedOutFromReady() {
        auto check = [](const QString &program) {
            qputenv("CANDEIA_CLAUDE", program.toUtf8());
            ProcessClaudeCode code;
            std::optional<ClaudeSetup> got;
            code.checkSetup([&](const ClaudeSetup &s) { got = s; });
            if (!QTest::qWaitFor([&] { return got.has_value(); }, 15000))
                QTest::qFail("the setup check never answered", __FILE__, __LINE__);
            return got.value_or(ClaudeSetup{ClaudeSetup::Ready, "timeout"});
        };
        const QString fake = FAKE_CLAUDE_EXECUTABLE();
        ClaudeSetup ready = check(fake);
        QCOMPARE(int(ready.state), int(ClaudeSetup::Ready));
        QCOMPARE(ready.version, QString("2.1.337 (Claude Code)"));
        QTemporaryDir dir;
        QCOMPARE(int(check(fakeClaudeWith(dir.path(), {{"FAKE_CLAUDE_AUTH", "1"}})).state), int(ClaudeSetup::NotLoggedIn));
        QCOMPARE(int(check("/nonexistent/claude").state), int(ClaudeSetup::Missing));
        // A failure that is not an answer is not "signed out": the start shows what is wrong.
        QCOMPARE(int(check(fakeClaudeWith(dir.path(), {{"FAKE_CLAUDE_AUTH_BROKEN", "1"}})).state), int(ClaudeSetup::Ready));
        // A relative override is relative to where the app is, not to where claude runs.
        QCOMPARE(int(check(QDir::current().relativeFilePath(fake)).state), int(ClaudeSetup::Ready));
        QCOMPARE(check(QDir::current().relativeFilePath(fake)).version, QString("2.1.337 (Claude Code)"));
        qunsetenv("CANDEIA_CLAUDE");
    }

    // The app may be started from a folder that is removed while it runs (a worktree).
    void claudeNeverInheritsAFolderOfTheAppThatMayBeGone() {
        // Restored even when an assertion returns early: the next tests must not inherit this.
        const auto restore = qScopeGuard([before = QDir::currentPath()] {
            qunsetenv("CANDEIA_CLAUDE");
            QDir::setCurrent(before);
        });
        QTemporaryDir root;
        const QString gone = root.filePath("gone");
        const QString log = root.filePath("log.json");
        QVERIFY(QDir().mkpath(gone));
        QVERIFY(QDir::setCurrent(gone));
        QVERIFY(QDir().rmdir(gone));
        {
            ProcessClaudeCode code;
            for (const bool signedOut : {false, true}) {
                qputenv("CANDEIA_CLAUDE", fakeClaudeWith(root.path(), {{"FAKE_CLAUDE_LOG", log},
                                                                       {"FAKE_CLAUDE_AUTH", signedOut ? "1" : "0"}})
                                              .toUtf8());
                std::optional<ClaudeSetup> got;
                code.checkSetup([&](const ClaudeSetup &s) { got = s; });
                QTRY_VERIFY_WITH_TIMEOUT(got.has_value(), 15000);
                QCOMPARE(int(got->state), int(signedOut ? ClaudeSetup::NotLoggedIn : ClaudeSetup::Ready));
            }
            code.start({});
            QJsonObject record;
            QTRY_VERIFY((record = readLog(log)).contains("cwd"));
            QCOMPARE(record.value("cwd").toString(), QDir(QDir::homePath()).canonicalPath());
        }
    }
};

QTEST_GUILESS_MAIN(ClaudeCodeTests)
#include "claudecode_tests.moc"

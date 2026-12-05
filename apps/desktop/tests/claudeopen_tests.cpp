#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QtTest>

#include "claudestream.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

// A folder under the harness' directory, as a plain folder or a git working tree.
QString makeFolder(Harness &h, const QString &relative, bool git = false) {
    const QString path = h.dir.filePath(relative);
    QDir().mkpath(path);
    if (git)
        QDir().mkpath(path + "/.git");
    return path;
}

// The `.claude.json` of the fake Claude Code home: `projects` with a trust flag per folder.
void writeClaudeJson(Harness &h, const QMap<QString, bool> &trust) {
    QJsonObject projects;
    for (auto it = trust.cbegin(); it != trust.cend(); ++it)
        projects.insert(it.key(), QJsonObject{{"hasTrustDialogAccepted", it.value()}, {"allowedTools", QJsonArray()}});
    // The rest of the file is the user's account and ids: the app must not care.
    const QJsonObject all{{"projects", projects}, {"oauthAccount", QJsonObject{{"emailAddress", "someone@example.com"}}}};
    QVERIFY(testsupport::write(h.claudeJson, QJsonDocument(all).toJson()));
}

} // namespace

// Ctrl+O: open a folder as a new Claude Code Session (ticket 277), through ClaudeOpener and the Chat.
class ClaudeOpenTests : public QObject {
    Q_OBJECT

private slots:
    // ---- Git and worktrees ----
    void aFolderInsideAGitRepositoryIsGitAndOneOutsideIsNot() {
        Harness h;
        const QString repo = makeFolder(h, "repo", true);
        const QString inner = makeFolder(h, "repo/apps/web");
        const QString plain = makeFolder(h, "plain");
        QVERIFY(ClaudeOpener::isGitFolder(repo));
        QVERIFY(ClaudeOpener::isGitFolder(inner));
        QVERIFY(!ClaudeOpener::isGitFolder(plain));
    }

    void aWorktreeHasAGitFileNotAFolder() {
        Harness h;
        const QString tree = makeFolder(h, "wt");
        QVERIFY(testsupport::write(tree + "/.git", "gitdir: /somewhere/.git/worktrees/wt\n"));
        QVERIFY(ClaudeOpener::isGitFolder(tree));
    }

    void theWorktreeNameComesFromTheSessionName() {
        QCOMPARE(ClaudeOpener::worktreeNameFor("Fix the parser!"), QString("fix-the-parser"));
        QCOMPARE(ClaudeOpener::worktreeNameFor("  Ação rápida 2 "), QString("a-o-r-pida-2"));
        QCOMPARE(ClaudeOpener::worktreeNameFor("   "), QString());
        QCOMPARE(ClaudeOpener::worktreeNameFor("***"), QString());
    }

    // ---- What Claude Code knows ----
    void aFolderIsKnownOnlyWhenClaudeJsonSaysTheTrustDialogWasAccepted() {
        Harness h;
        const QString folder = makeFolder(h, "proj");
        QVERIFY(!ClaudeOpener::trustedInClaudeJson(h.claudeJson, folder)); // no file at all
        writeClaudeJson(h, {{folder, false}}); // `claude -p` adds the entry without anybody accepting
        QVERIFY(!ClaudeOpener::trustedInClaudeJson(h.claudeJson, folder));
        writeClaudeJson(h, {{folder, true}});
        QVERIFY(ClaudeOpener::trustedInClaudeJson(h.claudeJson, folder));
        QVERIFY(ClaudeOpener::trustedInClaudeJson(h.claudeJson, folder + "/")); // a trailing slash is the same folder
    }

    void trustIsNotInheritedFromAParentFolderOnlyTheExactFolderCounts() {
        // Not verified that the CLI itself inherits it, so a folder under a trusted one is asked about.
        Harness h;
        const QString parent = makeFolder(h, "work");
        const QString child = makeFolder(h, "work/app");
        writeClaudeJson(h, {{parent, true}, {child, false}});
        QVERIFY(ClaudeOpener::trustedInClaudeJson(h.claudeJson, parent));
        QVERIFY(!ClaudeOpener::trustedInClaudeJson(h.claudeJson, child));
        QVERIFY(!ClaudeOpener::trustedInClaudeJson(h.claudeJson, makeFolder(h, "work/app/sub")));
        QVERIFY(!ClaudeOpener::trustedInClaudeJson(h.claudeJson, makeFolder(h, "other")));
    }

    void aBrokenFileCountsAsUnknownAndIsNeverWritten() {
        Harness h;
        const QString folder = makeFolder(h, "proj");
        QVERIFY(testsupport::write(h.claudeJson, "{ not json"));
        QVERIFY(!ClaudeOpener::trustedInClaudeJson(h.claudeJson, folder));
        writeClaudeJson(h, {{folder, true}});
        QFile original(h.claudeJson);
        QVERIFY(original.open(QIODevice::ReadOnly));
        const QByteArray before = original.readAll();
        original.close();
        QVERIFY(h.claudeOpen.choose(folder));
        h.claudeOpen.submit();
        QFile file(h.claudeJson);
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCOMPARE(file.readAll(), before);
    }

    void theClaudeJsonFollowsTheConfigFolder() {
        qputenv("CLAUDE_CONFIG_DIR", "/tmp/somewhere-claude");
        QCOMPARE(ClaudeOpener::claudeJsonPath(), QString("/tmp/somewhere-claude/.claude.json"));
        qunsetenv("CLAUDE_CONFIG_DIR");
        QCOMPARE(ClaudeOpener::claudeJsonPath(), QDir::homePath() + "/.claude.json");
    }

    // ---- The recent folders ----
    void theRecentFoldersAreTheFoldersOfTheSavedSessionsThatStillExist() {
        Harness h;
        const QString a = makeFolder(h, "a-repo");
        const QString gone = h.dir.filePath("gone-repo"); // the folder was deleted since
        const auto saved = [&](const QString &id, const QString &cwd, int seconds) {
            const QByteArray line = QByteArray("{\"type\":\"user\",\"uuid\":\"u1\",\"sessionId\":\"") + id.toUtf8()
                                    + "\",\"cwd\":\"" + cwd.toUtf8() + "\",\"message\":{\"role\":\"user\",\"content\":\"hi\"}}\n";
            h.claudeFolder.addTranscriptText(id, cwd, line, QDateTime::currentDateTimeUtc().addSecs(-seconds));
        };
        saved("5e55a10e-0271-4271-8271-000000000271", a, 3600);
        saved("5e55a10e-0271-4271-8271-000000000272", gone, 7200);
        QVERIFY(QTest::qWaitFor([&] { return h.claudeSessions.loaded(); }, 5000));
        const QVariantList recent = h.claudeOpen.recent();
        QCOMPARE(recent.size(), 1);
        QCOMPARE(recent.first().toMap().value("path").toString(), a);
        QCOMPARE(recent.first().toMap().value("label").toString(), QString("a-repo"));
    }

    // ---- Choosing ----
    void aPathThatIsNotAFolderStaysOnTheFirstStepWithAnError() {
        Harness h;
        h.claudeOpen.show();
        QVERIFY(h.workspace.openFolderOpen());
        QVERIFY(!h.claudeOpen.choose(h.dir.filePath("nothing-here")));
        QCOMPARE(h.claudeOpen.error(), QString("notFound"));
        QCOMPARE(h.claudeOpen.step(), QString("choose"));
        QVERIFY(testsupport::write(h.dir.filePath("a-file"), "x"));
        QVERIFY(!h.claudeOpen.choose(h.dir.filePath("a-file")));
        QCOMPARE(h.claudeOpen.error(), QString("notFolder"));
        QVERIFY(h.claudeOpen.choose(makeFolder(h, "ok")));
        QVERIFY(h.claudeOpen.error().isEmpty());
        QCOMPARE(h.claudeOpen.step(), QString("options"));
    }

    void theSystemPickerAnswersWithAFileUrl() {
        Harness h;
        const QString folder = makeFolder(h, "picked");
        QVERIFY(h.claudeOpen.choose(QUrl::fromLocalFile(folder).toString()));
        QCOMPARE(h.claudeOpen.folder(), folder);
        QCOMPARE(h.claudeOpen.folderLabel(), QString("picked"));
    }

    void theWorktreeOptionExistsOnlyInAGitFolder() {
        Harness h;
        QVERIFY(h.claudeOpen.choose(makeFolder(h, "plain")));
        QVERIFY(!h.claudeOpen.isGit());
        h.claudeOpen.setUseWorktree(true);
        QVERIFY(!h.claudeOpen.useWorktree());
        QVERIFY(h.claudeOpen.choose(makeFolder(h, "repo", true)));
        QVERIFY(h.claudeOpen.isGit());
        h.claudeOpen.setUseWorktree(true);
        QVERIFY(h.claudeOpen.useWorktree());
    }

    void closingTheFlowStartsItOverNextTime() {
        Harness h;
        h.claudeOpen.show();
        QVERIFY(h.claudeOpen.choose(makeFolder(h, "x")));
        h.claudeOpen.setName("something");
        h.claudeOpen.cancel();
        QVERIFY(!h.workspace.openFolderOpen());
        h.claudeOpen.show();
        QCOMPARE(h.claudeOpen.step(), QString("choose"));
        QVERIFY(h.claudeOpen.name().isEmpty());
        QVERIFY(h.claudeOpen.folder().isEmpty());
    }

    void escClosesTheFlowBeforeAnythingElse() {
        Harness h;
        h.workspace.setShortcutsOpen(true);
        h.claudeOpen.show();
        QVERIFY(h.workspace.escape());
        QVERIFY(!h.workspace.openFolderOpen());
        QVERIFY(h.workspace.shortcutsOpen());
    }

    // ---- Starting ----
    void aKnownFolderStartsAtOnceInATabWithTheNameAndAFreshSessionId() {
        Harness h;
        const QString folder = makeFolder(h, "proj");
        writeClaudeJson(h, {{folder, true}});
        h.claudeOpen.show();
        QVERIFY(h.claudeOpen.choose(folder));
        QVERIFY(h.claudeOpen.known());
        h.claudeOpen.setName("Fix the parser");
        QSignalSpy started(&h.claudeOpen, &ClaudeOpener::started);
        h.claudeOpen.submit();
        QCOMPARE(started.count(), 1);
        QVERIFY(!h.workspace.openFolderOpen());
        QTRY_COMPARE(h.claudeCode.processes().size(), 1); // after the `claude` check
        const ClaudeStartOptions &o = h.claudeCode.last()->options();
        QCOMPARE(o.cwd, folder);
        QCOMPARE(o.name, QString("Fix the parser"));
        QVERIFY(!o.useWorktree);
        QVERIFY(o.resumeId.isEmpty());
        QVERIFY(!o.sessionId.isEmpty());
        QCOMPARE(h.chat.activeKind(), QString("claude"));
        QCOMPARE(h.chat.activeClaude().value("id").toString(), o.sessionId);
        QCOMPARE(h.chat.activeClaude().value("title").toString(), QString("Fix the parser"));
        QCOMPARE(h.chat.activeClaude().value("cwd").toString(), folder);
        QVERIFY(h.chat.activeClaude().value("fresh").toBool());
        QVERIFY(!h.chat.activeClaude().value("readOnly").toBool());
        // It opened in the tab that was empty, not in a second one.
        QCOMPARE(h.chat.tabs().size(), 1);
        // The catalog is told whose process it is.
        QVERIFY(h.claudeCode.last()->pid() > 0);
        QVERIFY(h.claudeCode.last()->userTexts().isEmpty());
    }

    void withoutANameTheTabIsNamedAfterTheFolder() {
        Harness h;
        const QString folder = makeFolder(h, "my-project");
        QVERIFY(h.claudeOpen.choose(folder));
        h.claudeOpen.confirm(); // not asked yet: ignored on the options step
        QCOMPARE(h.claudeOpen.step(), QString("options"));
        h.claudeOpen.submit();
        QCOMPARE(h.chat.activeClaude().value("title").toString(), QString()); // still on the confirmation
        QCOMPARE(h.claudeOpen.step(), QString("confirm"));
        h.claudeOpen.confirm();
        QCOMPARE(h.chat.activeClaude().value("title").toString(), QString("my-project"));
        QTRY_COMPARE(h.claudeCode.processes().size(), 1);
        QVERIFY(h.claudeCode.last()->options().name.isEmpty());
    }

    void aFolderClaudeDoesNotKnowAsksFirstAndIsRememberedOnceConfirmed() {
        Harness h;
        const QString folder = makeFolder(h, "new-place");
        writeClaudeJson(h, {{folder, false}});
        h.claudeOpen.show();
        QVERIFY(h.claudeOpen.choose(folder));
        QVERIFY(!h.claudeOpen.known());
        h.claudeOpen.submit();
        QCOMPARE(h.claudeOpen.step(), QString("confirm"));
        QVERIFY(h.workspace.openFolderOpen());
        QVERIFY(h.claudeCode.processes().isEmpty()); // nothing runs before the answer
        QCOMPARE(h.chat.activeKind(), QString("task"));
        h.claudeOpen.back();
        QCOMPARE(h.claudeOpen.step(), QString("options"));
        h.claudeOpen.submit();
        h.claudeOpen.confirm();
        QVERIFY(!h.workspace.openFolderOpen());
        QTRY_COMPARE(h.claudeCode.processes().size(), 1);
        // The app remembers, in its own settings, without touching ~/.claude.json.
        h.claudeOpen.show();
        QVERIFY(h.claudeOpen.choose(folder));
        QVERIFY(h.claudeOpen.known());
        h.claudeOpen.submit();
        QVERIFY(!h.workspace.openFolderOpen()); // started, no second question
    }

    void aNewWorktreeIsAskedOfClaudeCodeWithTheNameOfTheSession() {
        Harness h;
        const QString repo = makeFolder(h, "repo", true);
        writeClaudeJson(h, {{repo, true}});
        QVERIFY(h.claudeOpen.choose(repo));
        h.claudeOpen.setName("Fix the parser");
        h.claudeOpen.setUseWorktree(true);
        h.claudeOpen.submit();
        QTRY_COMPARE(h.claudeCode.processes().size(), 1);
        const ClaudeStartOptions &o = h.claudeCode.last()->options();
        QCOMPARE(o.cwd, repo); // the repository: Claude Code makes the worktree from it
        QVERIFY(o.useWorktree);
        QCOMPARE(o.worktree, QString("fix-the-parser"));
        QCOMPARE(claudeArguments(o).last(), QString("fix-the-parser"));
        QVERIFY(h.chat.activeClaude().value("worktree").toBool());
    }

    void whileTheWorktreeIsBeingMadeTheTabSaysSoAndLaterItDoesNot() {
        Harness h;
        h.claudeCode.setOnStart([](FakeClaudeProcess *p) { p->setAnswerControl(false); }); // the hook is running
        const QString repo = makeFolder(h, "repo", true);
        writeClaudeJson(h, {{repo, true}});
        QVERIFY(h.claudeOpen.choose(repo));
        h.claudeOpen.setUseWorktree(true);
        h.claudeOpen.submit();
        QTRY_COMPARE(h.claudeCode.processes().size(), 1);
        QVERIFY(h.chat.activeClaude().value("creatingWorktree").toBool());
        QCOMPARE(h.chat.activeClaude().value("live").toString(), QString("starting"));
        h.claudeCode.last()->emitLine({{"type", "system"}, {"subtype", "session_state_changed"}, {"state", "idle"}});
        QVERIFY(!h.chat.activeClaude().value("creatingWorktree").toBool());
    }

    void aWorktreeThatFailsShowsAStartErrorAndCanBeTriedAgain() {
        Harness h;
        h.claudeCode.setOnStart([](FakeClaudeProcess *p) { p->setAnswerControl(false); });
        const QString repo = makeFolder(h, "repo", true);
        writeClaudeJson(h, {{repo, true}});
        QVERIFY(h.claudeOpen.choose(repo));
        h.claudeOpen.setUseWorktree(true);
        h.claudeOpen.submit();
        QTRY_COMPARE(h.claudeCode.processes().size(), 1);
        h.claudeCode.last()->emitStderr("pnpm: command not found\n");
        h.claudeCode.last()->finish(1);
        const QVariantMap error = h.chat.activeClaude().value("startError").toMap();
        QCOMPARE(error.value("kind").toString(), QString("worktree"));
        QVERIFY(error.value("detail").toString().contains("pnpm: command not found"));
        h.chat.retryClaudeStart();
        QCOMPARE(h.claudeCode.processes().size(), 2);
        QVERIFY(h.claudeCode.last()->options().useWorktree);
        QVERIFY(h.chat.activeClaude().value("startError").toMap().isEmpty());
    }

    void withoutClaudeInstalledNothingStartsAndTheTabSaysSo() {
        Harness h;
        h.claudeCode.setSetup(ClaudeSetup::Missing);
        const QString folder = makeFolder(h, "proj");
        writeClaudeJson(h, {{folder, true}});
        QVERIFY(h.claudeOpen.choose(folder));
        h.claudeOpen.submit();
        QTRY_COMPARE(h.chat.activeClaude().value("setup").toString(), QString("missing"));
        QVERIFY(h.claudeCode.processes().isEmpty());
        QCOMPARE(h.chat.activeKind(), QString("claude"));
    }

    void aSecondSessionGetsATabOfItsOwn() {
        Harness h;
        const QString a = makeFolder(h, "a");
        const QString b = makeFolder(h, "b");
        writeClaudeJson(h, {{a, true}, {b, true}});
        QVERIFY(h.claudeOpen.choose(a));
        h.claudeOpen.submit();
        QVERIFY(h.claudeOpen.choose(b));
        h.claudeOpen.submit();
        QCOMPARE(h.chat.tabs().size(), 2);
        QTRY_COMPARE(h.claudeCode.processes().size(), 2);
        QVERIFY(h.claudeCode.processes().at(0)->options().sessionId != h.claudeCode.processes().at(1)->options().sessionId);
    }
};

QTEST_MAIN(ClaudeOpenTests)
#include "claudeopen_tests.moc"

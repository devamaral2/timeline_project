#include <QDir>
#include <QProcess>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "fakerunner.h"
#include "processrunner.h"
#include "testsupport.h"
#include "workspace.h"
#include "worktree.h"

using testsupport::Harness;

namespace {

const QString kRepo = "/repos/proj";
const QString kFeature = "/repos/proj/.worktrees/feat-x";

// One git record as `git log` is asked to print it (see Worktree::loadCommits).
QString record(const QString &hash, const QString &author, qint64 time, const QString &subject, const QString &body = {}) {
    return hash + QChar(0x1f) + author + QChar(0x1f) + QString::number(time) + QChar(0x1f) + subject + QChar(0x1f) + body
           + QChar(0x1e) + "\n";
}

// A tiny git: what a repository with these worktrees answers to the few
// commands the Worktree asks, whichever flags it spells them with.
struct FakeGit {
    struct State {
        QString branch;
        int count = 0;
        QString log;
        bool originMain = true;
        bool localMain = true;
    };
    QList<QString> order; // paths, the main checkout first
    QMap<QString, State> states;
    QStringList ranges; // what rev-list was asked to count
    bool failList = false;

    void add(const QString &path, const State &state) {
        order << path;
        states.insert(path, state);
    }
    ProcessResult operator()(const QString &program, const QStringList &args, const QString &) {
        ProcessResult result;
        if (program != "git" || args.size() < 3 || args[0] != "-C") {
            result.exitCode = 127;
            return result;
        }
        const QString path = args[1];
        const QString verb = args[2];
        const State state = states.value(path);
        result.exitCode = 0;
        if (verb == "worktree") {
            if (failList) {
                result.exitCode = 1;
                result.err = "boom";
                return result;
            }
            auto repoOf = [](const QString &p) { return p.contains("/.worktrees/") ? p.left(p.indexOf("/.worktrees/")) : p; };
            for (const QString &each : order)
                if (repoOf(each) == repoOf(path))
                    result.out += "worktree " + each + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/"
                              + states.value(each).branch + "\n\n";
        } else if (verb == "rev-parse") {
            const QString ref = args.last();
            const bool found = (ref == "refs/remotes/origin/main" && state.originMain)
                               || (ref == "refs/heads/main" && state.localMain);
            result.exitCode = found ? 0 : 1;
        } else if (verb == "rev-list") {
            ranges << args.last();
            result.out = QString::number(state.count) + "\n";
        } else if (verb == "log") {
            result.out = state.log;
        }
        return result;
    }
};

// A worktree on a fake runner and a fake git: a repository /repos/proj with a
// second worktree, for a project named "proj".
struct Fixture {
    FakeLocalRunner runner;
    Workspace workspace;
    QTemporaryDir dir;
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};
    FakeGit git;
    std::unique_ptr<Worktree> worktree;

    Fixture() {
        git.add(kRepo, {"main", 0, {}});
        git.add(kFeature, {"feat/x", 3,
                           record("aaaaaaa1111111111111111111111111111111aa", "Ana", 1700000300, "Third", "More detail\nsecond line")
                               + record("bbbbbbb2222222222222222222222222222222bb", "Bob", 1700000200, "Second")
                               + record("ccccccc3333333333333333333333333333333cc", "Ana", 1700000100, "First", "\nLong story")});
        runner.setDir(kRepo, {});
        runner.setExists(kRepo + "/.git");
        runner.setHandler(std::ref(git));
        worktree = std::make_unique<Worktree>(&runner, &workspace, &settings, QStringList{"/nowhere", "/repos"});
        worktree->setPolling(false);
        worktree->setProbe([this](const QUrl &url, std::function<void(bool)> done) {
            probed << url.toString();
            QTimer::singleShot(0, [done, answers = probeAnswers] { done(answers); });
        });
    }
    void open(const QString &conversation = "c1", const QString &project = "proj") {
        workspace.setActiveConversation(conversation, project, false);
    }
    bool settle() { return QTest::qWaitFor([this] { return worktree->available() || !worktree->errorCode().isEmpty(); }) && QTest::qWaitFor([this] { return !worktree->loading(); }); }

    QStringList probed;
    bool probeAnswers = false;
};

// Runs git for real, with nothing of the user's configuration in the way.
QString git(const QString &dir, const QStringList &args) {
    QProcess process;
    process.setWorkingDirectory(dir);
    process.start("git", args);
    process.waitForFinished(20000);
    if (process.exitCode() != 0)
        qWarning("git %s failed: %s", qPrintable(args.join(' ')), qPrintable(QString::fromUtf8(process.readAllStandardError())));
    return QString::fromUtf8(process.readAllStandardOutput()).trimmed();
}

} // namespace

class WorktreeTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() {
        // The real-repository tests must not depend on the developer's git setup
        // (signing, hooks, default branch name).
        qputenv("GIT_CONFIG_GLOBAL", "/dev/null");
        qputenv("GIT_CONFIG_NOSYSTEM", "1");
        qputenv("GIT_AUTHOR_NAME", "Test");
        qputenv("GIT_AUTHOR_EMAIL", "test@example.com");
        qputenv("GIT_COMMITTER_NAME", "Test");
        qputenv("GIT_COMMITTER_EMAIL", "test@example.com");
    }

    // ---- which worktree, and why not ----

    void followsTheConversationInFrontAndStartsOnTheMainCheckout() {
        Fixture f;
        QVERIFY(!f.worktree->available());
        f.open();
        QVERIFY(f.settle());
        QVERIFY(f.worktree->available());
        QCOMPARE(f.worktree->repoPath(), kRepo);
        QCOMPARE(f.worktree->path(), kRepo);
        QCOMPARE(f.worktree->branch(), QString("main"));
        QCOMPARE(f.worktree->name(), QString("proj"));
        QVERIFY(f.worktree->isMain());
        QCOMPARE(f.worktree->worktrees().size(), 2);
        QCOMPARE(f.worktree->worktrees().at(1).toMap().value("path").toString(), kFeature);
        QCOMPARE(f.worktree->worktrees().at(1).toMap().value("branch").toString(), QString("feat/x"));
        QVERIFY(f.worktree->worktrees().at(0).toMap().value("current").toBool());
        QVERIFY(!f.worktree->worktrees().at(1).toMap().value("current").toBool());
    }

    void withoutAProjectThereIsNoWorktreeAndTheReasonSaysSo() {
        Fixture f;
        f.workspace.setActiveConversation("c1", "", false);
        QTRY_COMPARE(f.worktree->errorCode(), QString("noProject"));
        QVERIFY(!f.worktree->available());
        QVERIFY(!f.worktree->errorText().isEmpty());
        QCOMPARE(f.worktree->commitCount(), 0);
        QVERIFY(f.worktree->path().isEmpty());
        QCOMPARE(f.runner.callCount("run"), 0);
    }

    void aProjectWithoutARepositoryUnderTheRootsIsReported() {
        Fixture f;
        f.open("c1", "no-such-project");
        QTRY_COMPARE(f.worktree->errorCode(), QString("repoNotFound"));
        QVERIFY(!f.worktree->available());
        QVERIFY2(f.worktree->errorText().contains("no-such-project"), qPrintable(f.worktree->errorText()));
        QVERIFY2(f.worktree->errorText().contains("/repos"), qPrintable(f.worktree->errorText()));
    }

    void aFolderThatIsNotAGitRepositoryIsReported() {
        Fixture f;
        f.runner.removePath(kRepo + "/.git");
        f.open();
        QTRY_COMPARE(f.worktree->errorCode(), QString("notGitRepo"));
        QVERIFY(!f.worktree->available());
        QVERIFY2(f.worktree->errorText().contains("proj"), qPrintable(f.worktree->errorText()));
    }

    void gitFailingIsReportedAsSuch() {
        Fixture f;
        f.git.failList = true;
        f.open();
        QTRY_COMPARE(f.worktree->errorCode(), QString("gitFailed"));
        QVERIFY(!f.worktree->available());
    }

    void theErrorClearsWhenAnotherConversationHasARepository() {
        Fixture f;
        f.open("c1", "no-such-project");
        QTRY_COMPARE(f.worktree->errorCode(), QString("repoNotFound"));
        f.open("c2", "proj");
        QVERIFY(f.settle());
        QVERIFY(f.worktree->available());
        QVERIFY(f.worktree->errorCode().isEmpty());
        QVERIFY(f.worktree->errorText().isEmpty());
    }

    void theErrorTextIsTranslatedWhenTheLanguageChanges() {
        Fixture f;
        f.open("c1", "");
        QTRY_COMPARE(f.worktree->errorCode(), QString("noProject"));
        QSignalSpy changed(f.worktree.get(), &Worktree::errorChanged);
        f.worktree->retranslate();
        QCOMPARE(changed.count(), 1);
    }

    // ---- choosing and remembering ----

    void aChoiceIsRememberedPerConversation() {
        Fixture f;
        f.open("c1");
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QCOMPARE(f.worktree->path(), kFeature);
        QCOMPARE(f.worktree->branch(), QString("feat/x"));
        QVERIFY(!f.worktree->isMain());

        f.open("c2");
        QTRY_COMPARE(f.worktree->path(), kRepo); // another conversation: the main checkout
        f.open("c1");
        QTRY_COMPARE(f.worktree->path(), kFeature);
        QCOMPARE(f.worktree->branch(), QString("feat/x"));
        QVERIFY(f.worktree->worktrees().at(1).toMap().value("current").toBool());
    }

    void aChoiceSurvivesARestartOfTheApp() {
        Fixture f;
        f.open("c1");
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        f.settings.sync();

        Worktree again(&f.runner, &f.workspace, &f.settings, {"/repos"});
        again.setPolling(false);
        again.setProbe([](const QUrl &, std::function<void(bool)> done) { done(false); });
        again.refresh();
        QTRY_COMPARE(again.path(), kFeature);
    }

    void polling_pausesWhileTheWindowIsInactiveAndReadsAtOnceOnReturn() {
        Fixture f;
        f.open("c1");
        QVERIFY(f.settle());
        f.worktree->setPolling(true);
        QVERIFY(f.worktree->pollInterval() > 0);
        f.workspace.setWindowActive(false);
        QCOMPARE(f.worktree->pollInterval(), 0);
        const auto before = f.runner.calls().size();
        f.workspace.setWindowActive(true);
        QTRY_VERIFY(f.runner.calls().size() > before);
        QTRY_VERIFY(f.worktree->pollInterval() > 0);
    }

    void aChosenWorktreeThatIsGoneFallsBackToTheMainCheckout() {
        Fixture f;
        f.open("c1");
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        f.git.order.removeOne(kFeature);
        f.worktree->refresh();
        QTRY_COMPARE(f.worktree->path(), kRepo);
    }

    void aRefreshThatFindsNothingNewAnnouncesNothing() {
        // A new array makes the picker rebuild its rows, and polling refreshes often.
        Fixture f;
        f.open();
        QVERIFY(f.settle());
        QSignalSpy worktrees(f.worktree.get(), &Worktree::worktreesChanged);
        QSignalSpy identity(f.worktree.get(), &Worktree::worktreeChanged);
        QSignalSpy error(f.worktree.get(), &Worktree::errorChanged);
        f.worktree->refresh();
        QTRY_VERIFY(f.runner.callCount("run", "git -C /repos/proj worktree list") >= 2);
        QTRY_VERIFY(!f.worktree->loading());
        QCOMPARE(worktrees.count(), 0);
        QCOMPARE(identity.count(), 0);
        QCOMPARE(error.count(), 0);
    }

    void openingThePanelRetriesAfterAnError() {
        Fixture f;
        f.git.failList = true;
        f.open();
        QTRY_COMPARE(f.worktree->errorCode(), QString("gitFailed"));
        f.git.failList = false;
        f.workspace.openTool("worktree");
        QTRY_VERIFY(f.worktree->available());
    }

    void choosingAnUnknownPathChangesNothing() {
        Fixture f;
        f.open();
        QVERIFY(f.settle());
        f.worktree->chooseWorktree("/somewhere/else");
        QCOMPARE(f.worktree->path(), kRepo);
    }

    // ---- commits ----

    void theCountIsTheBranchCommitsNotInOriginMain() {
        Fixture f;
        f.open();
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QTRY_COMPARE(f.worktree->commitCount(), 3);
        QCOMPARE(f.worktree->commitsScope(), QString("branch"));
        QCOMPARE(f.worktree->commitsBase(), QString("origin/main"));
        QVERIFY(f.git.ranges.contains("origin/main..HEAD"));
    }

    void theBaseIsMainWhenThereIsNoOriginMain() {
        Fixture f;
        f.git.states[kFeature].originMain = false;
        f.open();
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QTRY_COMPARE(f.worktree->commitCount(), 3);
        QCOMPARE(f.worktree->commitsBase(), QString("main"));
        QVERIFY(f.git.ranges.contains("main..HEAD"));
    }

    void commitsCarryHashSubjectAndSummary() {
        Fixture f;
        f.open();
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QTRY_COMPARE(f.worktree->commits().size(), 3);
        const QVariantMap first = f.worktree->commits().at(0).toMap();
        QCOMPARE(first.value("hash").toString(), QString("aaaaaaa"));
        QCOMPARE(first.value("fullHash").toString(), QString("aaaaaaa1111111111111111111111111111111aa"));
        QCOMPARE(first.value("subject").toString(), QString("Third"));
        QCOMPARE(first.value("summary").toString(), QString("More detail"));
        QCOMPARE(first.value("author").toString(), QString("Ana"));
        QCOMPARE(first.value("time").toLongLong(), 1700000300000LL);
        QCOMPARE(f.worktree->commits().at(1).toMap().value("summary").toString(), QString());
        // The first non-empty line of a body that starts with a blank one.
        QCOMPARE(f.worktree->commits().at(2).toMap().value("summary").toString(), QString("Long story"));
        // No line counts anywhere.
        QVERIFY(!first.contains("added"));
        QVERIFY(!first.contains("deleted"));
    }

    void theMainCheckoutShowsTheRecentHistory() {
        Fixture f;
        f.git.states[kRepo].count = 7;
        f.git.states[kRepo].log = record("ddddddd4444444444444444444444444444444dd", "Ana", 1700000400, "Recent");
        f.open();
        QVERIFY(f.settle());
        QTRY_COMPARE(f.worktree->commitCount(), 7);
        QCOMPARE(f.worktree->commitsScope(), QString("recent"));
        QCOMPARE(f.worktree->commits().size(), 1);
        QCOMPARE(f.worktree->recentDays(), 14);
    }

    void withoutAnyBaseTheHistoryIsTheRecentOne() {
        Fixture f;
        f.git.states[kFeature].originMain = false;
        f.git.states[kFeature].localMain = false;
        f.open();
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QTRY_COMPARE(f.worktree->commitsScope(), QString("recent"));
    }

    void aBranchWithoutCommitsHasAnEmptyList() {
        Fixture f;
        f.git.states[kFeature].count = 0;
        f.git.states[kFeature].log.clear();
        f.open();
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QTRY_VERIFY(f.worktree->path() == kFeature && !f.worktree->loading());
        QCOMPARE(f.worktree->commitCount(), 0);
        QVERIFY(f.worktree->commits().isEmpty());
    }

    // ---- preview and environment ----

    void thePreviewUrlComesFromTheWorktreesEnvFile() {
        Fixture f;
        f.runner.setFile(kFeature + "/.env.local", "WEB_PORT=3010\nWORKTREE_SLUG=feat-x\n");
        f.open();
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->previewUrl(), QString("https://main.braid.local:8443"));
        f.worktree->chooseWorktree(kFeature);
        QTRY_COMPARE(f.worktree->previewUrl(), QString("https://feat-x.braid.local:8443"));
    }

    void aWorktreeWithoutASlugHasNoPreview() {
        Fixture f;
        f.runner.setFile(kFeature + "/.env.local", "WEB_PORT=3010\n");
        f.open();
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QTRY_VERIFY(f.worktree->path() == kFeature && !f.worktree->loading());
        QVERIFY(f.worktree->previewUrl().isEmpty());
        QCOMPARE(f.probed.size(), 1); // only the main checkout's preview was probed
    }

    void stepsReportEachLocalCheck() {
        Fixture f;
        f.runner.setDir(kRepo + "/node_modules", {});
        f.runner.setFile(kRepo + "/.data/api.sqlite", "x");
        f.runner.setFile(kRepo + "/.agents/runtime/dev.pid", "4242\n");
        f.runner.setExists("/proc/4242");
        f.probeAnswers = true;
        f.open();
        QTRY_COMPARE(f.worktree->environment(), QString("ready"));
        const QVariantList steps = f.worktree->steps();
        QStringList keys, states;
        for (const QVariant &step : steps) {
            keys << step.toMap().value("key").toString();
            states << step.toMap().value("state").toString();
        }
        QCOMPARE(keys, (QStringList{"git", "modules", "database", "servers", "preview"}));
        QCOMPARE(states, (QStringList{"done", "done", "done", "done", "done"}));
        QVERIFY(steps.at(3).toMap().value("detail").toString().contains("4242"));
        QCOMPARE(steps.at(4).toMap().value("detail").toString(), QString("https://main.braid.local:8443"));
        QVERIFY(!f.worktree->deployRunning());
        QCOMPARE(f.probed, QStringList{"https://main.braid.local:8443"});
    }

    void missingPiecesFailTheirSteps() {
        Fixture f;
        f.open();
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->environment(), QString("stopped"));
        QStringList states;
        for (const QVariant &step : f.worktree->steps())
            states << step.toMap().value("state").toString();
        QCOMPARE(states, (QStringList{"done", "failed", "failed", "failed", "failed"}));
        QVERIFY(!f.worktree->deployRunning());
    }

    void aDeadPidIsNotAliveServers() {
        Fixture f;
        f.runner.setFile(kRepo + "/.agents/runtime/dev.pid", "4242\n"); // no /proc/4242
        f.open();
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->steps().at(3).toMap().value("state").toString(), QString("failed"));
        QCOMPARE(f.worktree->environment(), QString("stopped"));
    }

    void serversUpButPreviewSilentMeansTheDeployIsRunning() {
        Fixture f;
        f.runner.setFile(kRepo + "/.agents/runtime/dev.pid", "4242\n");
        f.runner.setExists("/proc/4242");
        f.open();
        QTRY_COMPARE(f.worktree->environment(), QString("starting"));
        QVERIFY(f.worktree->deployRunning());
    }

    void deployRunningDoesNotFlickerWhileARefreshIsInFlight() {
        Fixture f;
        f.runner.setFile(kRepo + "/.agents/runtime/dev.pid", "4242\n");
        f.runner.setExists("/proc/4242");
        f.open();
        QTRY_VERIFY(f.worktree->deployRunning());
        QSignalSpy changed(f.worktree.get(), &Worktree::environmentChanged);
        f.runner.holdReplies(true);
        f.worktree->refresh();
        QTest::qWait(30);
        QVERIFY(f.worktree->deployRunning());
        QCOMPARE(changed.count(), 0);
        f.runner.holdReplies(false);
        QTRY_VERIFY(!f.worktree->loading());
        QVERIFY(f.worktree->deployRunning());
    }

    void theLogIsTheTailOfDevLogWithoutColourCodes() {
        Fixture f;
        f.runner.setFile(kRepo + "/.agents/runtime/dev.log",
                         "\x1b[32mready\x1b[0m in 3s\n\x1b[1;31merror\x1b[39m: oops\nplain\n");
        f.open();
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->logText(), QString("ready in 3s\nerror: oops\nplain\n"));
    }

    void theFullLogOpensInTheSystemDefaultApp() {
        Fixture f;
        QList<QUrl> opened;
        f.worktree->setLogOpener([&opened](const QUrl &url) {
            opened << url;
            return true;
        });
        QVERIFY(!f.worktree->openFullLog()); // no worktree yet: nothing to open
        QVERIFY(opened.isEmpty());
        f.runner.setFile(kRepo + "/.agents/runtime/dev.log", "ready\n");
        f.open();
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->logPath(), kRepo + "/.agents/runtime/dev.log");
        QVERIFY(f.worktree->openFullLog());
        QCOMPARE(opened, QList<QUrl>{QUrl::fromLocalFile(kRepo + "/.agents/runtime/dev.log")});
        f.worktree->chooseWorktree(kFeature);
        QTRY_COMPARE(f.worktree->path(), kFeature);
        QVERIFY(f.worktree->openFullLog());
        QCOMPARE(opened.last(), QUrl::fromLocalFile(kFeature + "/.agents/runtime/dev.log"));
    }

    void theLogReadIsBoundedToItsTail() {
        Fixture f;
        f.runner.setFile(kRepo + "/.agents/runtime/dev.log", "x");
        f.open();
        QVERIFY(f.settle());
        QCOMPARE(f.runner.callCount("readText", kRepo + "/.agents/runtime/dev.log"), 1);
        QVERIFY(Worktree::kMaxLogBytes > 0);
    }

    void refreshReadsAgain() {
        Fixture f;
        f.open();
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->logText(), QString());
        f.runner.setFile(kRepo + "/.agents/runtime/dev.log", "later\n");
        f.worktree->refresh();
        QTRY_COMPARE(f.worktree->logText(), QString("later\n"));
    }

    // ---- stale answers ----

    void theLateAnswerOfAnEarlierConversationIsDropped() {
        Fixture f;
        f.runner.setDir("/repos/other", {});
        f.runner.setExists("/repos/other/.git");
        f.git.add("/repos/other", {"other-branch", 0, {}});
        f.runner.holdReplies(true);
        f.open("c1", "proj");
        f.open("c2", "other");
        QTest::qWait(20);
        f.runner.holdReplies(false);
        QTRY_VERIFY(f.worktree->available());
        QTest::qWait(100);
        QCOMPARE(f.worktree->projectName(), QString("other"));
        QCOMPARE(f.worktree->repoPath(), QString("/repos/other"));
    }

    void anEmptyTabLeavesNoWorktreeBehind() {
        Fixture f;
        f.open();
        QVERIFY(f.settle());
        f.workspace.setActiveConversation("", "", false);
        QTRY_VERIFY(!f.worktree->available());
        QVERIFY(f.worktree->path().isEmpty());
        QVERIFY(f.worktree->commits().isEmpty());
        QVERIFY(f.worktree->worktrees().isEmpty());
    }

    // ---- real git ----

    void aRealRepositoryAndItsWorktrees() {
        QTemporaryDir root;
        const QString base = QDir(root.path()).canonicalPath();
        const QString repo = base + "/repos/realproj";
        const QString linked = base + "/linked";
        QVERIFY(QDir().mkpath(repo));
        git(repo, {"init", "-q", "-b", "main"});
        git(repo, {"commit", "-q", "--allow-empty", "-m", "Root one"});
        git(repo, {"commit", "-q", "--allow-empty", "-m", "Root two"});
        git(repo, {"worktree", "add", "-q", "-b", "feature/real", linked});
        git(linked, {"commit", "-q", "--allow-empty", "-m", "Feature one", "-m", "Why it matters"});
        git(linked, {"commit", "-q", "--allow-empty", "-m", "Feature two"});
        testsupport::write(linked + "/.env.local", "WORKTREE_SLUG=linked\n");
        QDir(linked).mkpath(".agents/runtime");
        testsupport::write(linked + "/.agents/runtime/dev.log", "\x1b[36mhello\x1b[0m\n");

        ProcessRunner runner;
        Workspace workspace;
        QSettings settings(base + "/settings.ini", QSettings::IniFormat);
        Worktree worktree(&runner, &workspace, &settings, {base + "/missing", base + "/repos"});
        worktree.setPolling(false);
        worktree.setProbe([](const QUrl &, std::function<void(bool)> done) { done(false); });
        workspace.setActiveConversation("real", "realproj", false);

        QTRY_VERIFY_WITH_TIMEOUT(worktree.available() && !worktree.loading(), 15000);
        QCOMPARE(worktree.repoPath(), repo);
        QCOMPARE(worktree.path(), repo);
        QCOMPARE(worktree.branch(), QString("main"));
        QCOMPARE(worktree.worktrees().size(), 2);
        QCOMPARE(worktree.commitsScope(), QString("recent"));
        QCOMPARE(worktree.commitCount(), 2);
        QCOMPARE(worktree.commits().size(), 2);
        QCOMPARE(worktree.commits().at(0).toMap().value("subject").toString(), QString("Root two"));
        QCOMPARE(worktree.commits().at(0).toMap().value("hash").toString().size(), 7);

        worktree.chooseWorktree(linked);
        QTRY_VERIFY_WITH_TIMEOUT(worktree.branch() == "feature/real" && worktree.commitCount() == 2 && !worktree.loading(), 15000);
        QCOMPARE(worktree.commitsScope(), QString("branch"));
        QCOMPARE(worktree.commitsBase(), QString("main"));
        QCOMPARE(worktree.commits().size(), 2);
        QCOMPARE(worktree.commits().at(0).toMap().value("subject").toString(), QString("Feature two"));
        QCOMPARE(worktree.commits().at(1).toMap().value("subject").toString(), QString("Feature one"));
        QCOMPARE(worktree.commits().at(1).toMap().value("summary").toString(), QString("Why it matters"));
        QCOMPARE(worktree.previewUrl(), QString("https://linked.braid.local:8443"));
        QCOMPARE(worktree.logText(), QString("hello\n"));
        QCOMPARE(worktree.steps().at(0).toMap().value("state").toString(), QString("done"));
    }

    void aRealFolderThatIsNotARepository() {
        QTemporaryDir root;
        const QString base = QDir(root.path()).canonicalPath();
        QVERIFY(QDir().mkpath(base + "/repos/plain"));
        ProcessRunner runner;
        Workspace workspace;
        Worktree worktree(&runner, &workspace, nullptr, {base + "/repos"});
        worktree.setPolling(false);
        workspace.setActiveConversation("c", "plain", false);
        QTRY_COMPARE_WITH_TIMEOUT(worktree.errorCode(), QString("notGitRepo"), 15000);
    }

    // ---- the preview probe ----

    void theNetworkProbeSaysWhetherAnythingAnswersBelow500() {
        testsupport::HttpStub stub;
        int status = 200;
        stub.setHandler([&](const testsupport::HttpStub::Request &) { return testsupport::HttpStub::Response{status, "{}", {}}; });
        const Worktree::Probe probe = Worktree::networkProbe(this);
        auto ask = [&](int answerWith) {
            status = answerWith;
            int result = -1;
            probe(QUrl(stub.url() + "/"), [&](bool answered) { result = answered; });
            (void)QTest::qWaitFor([&] { return result != -1; }, 5000);
            return result;
        };
        QCOMPARE(ask(200), 1);
        QCOMPARE(ask(404), 1);
        QCOMPARE(ask(502), 0);
        stub.close();
        QCOMPARE(ask(200), 0);
    }

    // ---- the window ----

    void theWorktreePanelShowsBranchPathPreviewAndSteps() {
        Harness h;
        h.runner.setDir("/repos/proj", {});
        h.runner.setExists("/repos/proj/.git");
        FakeGit git;
        git.add("/repos/proj", {"feat/panel", 4, record("1234567aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Ana", 1700000000, "Do it")});
        git.states["/repos/proj"].branch = "feat/panel";
        h.runner.setHandler(std::ref(git));
        h.runner.setFile("/repos/proj/.env.local", "WORKTREE_SLUG=panel\n");
        h.runner.setFile("/repos/proj/.agents/runtime/dev.pid", "77\n");
        h.runner.setExists("/proc/77");
        h.worktree.setProbe([](const QUrl &, std::function<void(bool)> done) { done(true); });
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.workspace.openTool("worktree");
        QTRY_VERIFY(h.shown("worktreeBranch"));
        QCOMPARE(h.find("worktreeBranch")->property("text").toString(), QString("feat/panel"));
        QCOMPARE(h.find("worktreePath")->property("text").toString(), QString("/repos/proj"));
        QTRY_COMPARE(h.find("worktreePreviewUrl")->property("text").toString(), QString("https://main.braid.local:8443"));
        for (const char *key : {"git", "modules", "database", "servers", "preview"})
            QVERIFY2(h.shown(QString("worktreeStep:") + key), key);
        QVERIFY(h.shown("worktreeExtend"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void extendingTheDeployPageShowsEveryStepAndTheWholeLogAndEscapeSteps() {
        Harness h;
        h.runner.setDir("/repos/proj", {});
        h.runner.setExists("/repos/proj/.git");
        FakeGit git;
        git.add("/repos/proj", {"main", 0, {}});
        h.runner.setHandler(std::ref(git));
        QString log;
        for (int i = 1; i <= 40; ++i)
            log += QString("log line %1\n").arg(i);
        h.runner.setFile("/repos/proj/.agents/runtime/dev.log", log);
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.workspace.openTool("worktree");
        QTRY_VERIFY(h.shown("worktreeLog"));
        QTRY_VERIFY(h.find("worktreeLog")->property("text").toString().contains("log line 40"));
        // Compact: only the recent lines.
        QVERIFY(!h.find("worktreeLog")->property("text").toString().contains("log line 1\n"));

        h.click(h.find("worktreeExtend"));
        QVERIFY(h.workspace.drawerExpanded());
        QTRY_VERIFY(!h.shown("chatStream"));
        QTRY_VERIFY(h.find("worktreeLog")->property("text").toString().contains("log line 1\n"));
        QVERIFY(h.find("worktreeLog")->property("text").toString().contains("log line 40"));
        for (const char *key : {"git", "modules", "database", "servers", "preview"})
            QVERIFY2(h.shown(QString("worktreeStep:") + key), key);

        h.key(Qt::Key_Escape);
        QVERIFY(!h.workspace.drawerExpanded());
        QCOMPARE(h.workspace.drawerTool(), QString("worktree"));
        QTRY_VERIFY(h.shown("chatStream"));
        QTRY_VERIFY(!h.find("worktreeLog")->property("text").toString().contains("log line 1\n"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theOpenFullLogActionHandsTheLogFileToTheSystem() {
        Harness h;
        h.runner.setDir("/repos/proj", {});
        h.runner.setExists("/repos/proj/.git");
        FakeGit git;
        git.add("/repos/proj", {"main", 0, {}});
        h.runner.setHandler(std::ref(git));
        h.runner.setFile("/repos/proj/.agents/runtime/dev.log", "log line 1\n");
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.workspace.openTool("worktree");
        QTRY_VERIFY(h.shown("worktreeOpenLog"));
        h.click(h.find("worktreeOpenLog"));
        QCOMPARE(h.openedUrls, QList<QUrl>{QUrl::fromLocalFile("/repos/proj/.agents/runtime/dev.log")});
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void thePanelSaysWhyThereIsNoWorktree() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "ghost", false);
        h.workspace.openTool("worktree");
        QTRY_VERIFY(h.shown("worktreeUnavailable"));
        QTRY_VERIFY2(h.find("worktreeUnavailableReason")->property("text").toString().contains("ghost"),
                     qPrintable(h.find("worktreeUnavailableReason")->property("text").toString()));
        QVERIFY(!h.shown("worktreeBranch"));
        h.workspace.openTool("commits");
        QTRY_VERIFY(h.shown("commitsUnavailable"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void thePickerSwitchesTheWorktreeAndTheCommitsFollow() {
        Harness h;
        h.runner.setDir("/repos/proj", {});
        h.runner.setExists("/repos/proj/.git");
        FakeGit git;
        git.add("/repos/proj", {"main", 0, {}});
        git.add("/repos/proj/.worktrees/other", {"feat/other", 2,
                                                  record("9999999aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Ana", 1700000000, "One")
                                                      + record("8888888aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Ana", 1699990000, "Two")});
        h.runner.setHandler(std::ref(git));
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.workspace.openTool("worktree");
        QTRY_VERIFY(h.shown("worktreePicker"));
        h.click(h.find("worktreePicker"));
        QTRY_VERIFY(h.shown("worktreeChoice:other") && h.find("worktreeChoice:other")->width() > 0);
        h.click(h.find("worktreeChoice:other"));
        QTRY_COMPARE(h.worktree.path(), QString("/repos/proj/.worktrees/other"));
        QTRY_COMPARE(h.find("worktreeBranch")->property("text").toString(), QString("feat/other"));

        h.workspace.openTool("commits");
        QTRY_VERIFY(h.shown("commitRow:9999999"));
        QVERIFY(h.shown("commitRow:8888888"));
        QCOMPARE(h.find("commitsCount")->property("text").toString(), QString("2 commits"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theCommitsPanelListsTheRealHistoryWithHashSubjectAndSummary() {
        Harness h;
        h.runner.setDir("/repos/proj", {});
        h.runner.setExists("/repos/proj/.git");
        FakeGit git;
        git.add("/repos/proj", {"feat/c", 1, record("abcdef0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Ana", 1700000000, "Fix the thing", "Because it broke")});
        git.states["/repos/proj"].branch = "feat/c";
        h.runner.setHandler(std::ref(git));
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.workspace.openTool("commits");
        QTRY_VERIFY(h.shown("commitRow:abcdef0"));
        QVERIFY(h.find("commitRow:abcdef0")->property("subject").toString() == "Fix the thing");
        QVERIFY(h.find("commitRow:abcdef0")->property("summary").toString() == "Because it broke");
        QVERIFY(h.find("commitRow:abcdef0")->property("hash").toString() == "abcdef0");
        // Only a count, never added/removed lines.
        const QString counted = h.find("commitsCount")->property("text").toString();
        QCOMPARE(counted, QString("1 commit"));
        QVERIFY(!counted.contains('+') && !counted.contains('-'));
        QVERIFY_NO_QML_WARNINGS(h);
    }
};

QTEST_MAIN(WorktreeTests)
#include "worktree_tests.moc"

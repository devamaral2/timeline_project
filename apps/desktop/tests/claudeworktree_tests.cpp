#include <QSettings>
#include <QTemporaryDir>
#include <QtTest>

#include "fakerunner.h"
#include "filetree.h"
#include "terminal.h"
#include "workspace.h"
#include "worktree.h"

namespace {

const QString kRepo = "/repos/proj";
const QString kFeature = "/repos/proj/.worktrees/feat-x";
const QString kPlain = "/scratch/notes";

// A tiny git that knows one repository with two worktrees and answers `worktree
// list` from any folder inside it (like the real one) and "not a repository"
// from anywhere else.
struct FakeGit {
    int lists = 0;
    ProcessResult operator()(const QString &program, const QStringList &args, const QString &) {
        ProcessResult result;
        if (program != "git" || args.size() < 3 || args[0] != "-C") {
            result.exitCode = 127;
            return result;
        }
        const QString path = args[1];
        const QString verb = args[2];
        result.exitCode = 0;
        if (verb == "worktree") {
            ++lists;
            if (!(path == kRepo || path.startsWith(kRepo + "/"))) {
                result.exitCode = 128;
                result.err = "fatal: not a git repository (or any of the parent directories): .git";
                return result;
            }
            result.out = "worktree " + kRepo + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/main\n\n"
                         + "worktree " + kFeature + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/feat/x\n\n";
        } else if (verb == "rev-parse") {
            result.exitCode = 1;
        } else if (verb == "rev-list") {
            result.out = path == kFeature ? "3\n" : "0\n";
        }
        return result;
    }
};

struct Fixture {
    FakeLocalRunner runner;
    Workspace workspace;
    QTemporaryDir dir;
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};
    FakeGit git;
    std::unique_ptr<Worktree> worktree;

    Fixture() {
        runner.setDir(kRepo, {});
        runner.setExists(kRepo + "/.git");
        runner.setHandler(std::ref(git));
        worktree = std::make_unique<Worktree>(&runner, &workspace, &settings, QStringList{"/repos"});
        worktree->setPolling(false);
        worktree->setProbe([](const QUrl &, std::function<void(bool)> done) { QTimer::singleShot(0, [done] { done(false); }); });
    }
    void open(const QString &folder, const QString &id = "s1", const QString &title = "A session") {
        workspace.setActiveClaudeSession(id, folder, title);
    }
    bool settle() {
        return QTest::qWaitFor([this] { return worktree->available() || !worktree->errorCode().isEmpty(); })
               && QTest::qWaitFor([this] { return !worktree->loading(); });
    }
};

} // namespace

// With a Claude Code Session in front the worktree is the one of the session's
// folder: the right bar's Worktree, Commits, Files, Terminal and Browser follow it.
class ClaudeWorktreeTests : public QObject {
    Q_OBJECT

private slots:
    void theMainCheckoutOfTheSessionsFolderIsTheWorktree() {
        Fixture f;
        f.open(kRepo);
        QVERIFY(f.settle());
        QVERIFY(f.worktree->available());
        QCOMPARE(f.worktree->path(), kRepo);
        QCOMPARE(f.worktree->branch(), QString("main"));
        QVERIFY(f.worktree->isMain());
        QCOMPARE(f.worktree->repoPath(), kRepo);
    }

    void aLinkedWorktreeFolderIsThatWorktreeNotTheMainCheckout() {
        Fixture f;
        f.open(kFeature);
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->path(), kFeature);
        QCOMPARE(f.worktree->branch(), QString("feat/x"));
        QVERIFY(!f.worktree->isMain());
        QCOMPARE(f.worktree->repoPath(), kRepo);
        QCOMPARE(f.worktree->worktrees().size(), 2);
        QVERIFY(f.worktree->worktrees().at(1).toMap().value("current").toBool());
        QTRY_COMPARE(f.worktree->commitCount(), 3);
    }

    void aFolderInsideAWorktreeIsThatWorktree() {
        Fixture f;
        f.open(kFeature + "/apps/web");
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->path(), kFeature);
        f.open(kRepo + "/apps/web", "s2");
        QTRY_COMPARE(f.worktree->path(), kRepo);
    }

    void aFolderThatIsNotARepositoryIsSaidSoWithItsName() {
        Fixture f;
        f.open(kPlain);
        QVERIFY(f.settle());
        QVERIFY(!f.worktree->available());
        QCOMPARE(f.worktree->errorCode(), QString("notGitRepo"));
        QVERIFY2(f.worktree->errorText().contains(kPlain), qPrintable(f.worktree->errorText()));
        QVERIFY(f.worktree->path().isEmpty());
    }

    void aSessionWithoutAFolderHasNoWorktree() {
        Fixture f;
        f.open("");
        f.workspace.setActiveClaudeSession("s1", "", "x");
        QCOMPARE(f.runner.callCount("run"), 0);
        QVERIFY(!f.worktree->available());
    }

    void renamingTheSessionDoesNotReadGitAgain() {
        Fixture f;
        f.open(kRepo);
        QVERIFY(f.settle());
        const int lists = f.git.lists;
        f.workspace.setActiveClaudeSession("s1", kRepo, "A better name");
        QTest::qWait(30);
        QCOMPARE(f.git.lists, lists);
        QVERIFY(f.worktree->available());
    }

    void goingBackToAChatTaskRestoresTheProjectLookup() {
        Fixture f;
        f.open(kFeature);
        QVERIFY(f.settle());
        f.workspace.setActiveClaudeSession({}, {}, {});
        f.workspace.setActiveConversation("c1", "proj", false);
        QTRY_VERIFY(f.worktree->available() && f.worktree->path() == kRepo);
        QVERIFY(QTest::qWaitFor([&] { return !f.worktree->loading(); }));
        // The chat task's worktree is the project's repository, as before.
        QCOMPARE(f.worktree->branch(), QString("main"));
    }

    void leavingTheSessionForNothingClearsTheWorktree() {
        Fixture f;
        f.open(kRepo);
        QVERIFY(f.settle());
        f.workspace.setActiveClaudeSession({}, {}, {});
        QTRY_VERIFY(!f.worktree->available());
        QVERIFY(f.worktree->path().isEmpty());
    }

    void anotherWorktreeChosenInASessionStaysWhileItIsRefreshedButIsNotRemembered() {
        Fixture f;
        f.open(kRepo);
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QCOMPARE(f.worktree->path(), kFeature);
        f.worktree->refresh();
        QVERIFY(QTest::qWaitFor([&] { return !f.worktree->loading(); }));
        QCOMPARE(f.worktree->path(), kFeature);
        QVERIFY(f.settings.allKeys().isEmpty());
        // Another session of the same folder starts on its own folder.
        f.open(kRepo, "s2");
        QVERIFY(QTest::qWaitFor([&] { return f.worktree->path() == kRepo && !f.worktree->loading(); }));
    }

    void theFilesAndTheTerminalWorkInTheSessionsFolder() {
        Fixture f;
        FileTree files(&f.runner, f.worktree.get());
        Terminal terminal(&f.runner, f.worktree.get(), &f.workspace);
        f.open(kFeature);
        QVERIFY(f.settle());
        QCOMPARE(files.root(), kFeature);
        QCOMPARE(terminal.cwd(), kFeature);
    }
    void aFolderChosenInASessionYieldsWhenTheSessionsFolderMoves() {
        Fixture f;
        f.open(kRepo);
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        QCOMPARE(f.worktree->path(), kFeature);
        // The session itself went into another folder (a worktree it made): the panel follows it.
        f.workspace.setActiveClaudeSession("s1", kRepo + "/apps/web", "A session");
        QVERIFY(QTest::qWaitFor([&] { return f.worktree->path() == kRepo && !f.worktree->loading(); }));
    }

    void aSessionOpenedThroughASymlinkFindsTheWorktreeGitReportsForThePhysicalPath() {
        Fixture f;
        QTemporaryDir real;
        const QString root = QFileInfo(real.path()).canonicalFilePath();
        const QString main = root + "/proj";
        const QString feature = root + "/proj-feature";
        QVERIFY(QDir().mkpath(main));
        QVERIFY(QDir().mkpath(feature));
        const QString link = root + "/link-to-feature";
        QVERIFY(QFile::link(feature, link));
        f.runner.setHandler([main, feature](const QString &, const QStringList &args, const QString &) {
            ProcessResult result;
            result.exitCode = 0;
            if (args.size() > 2 && args[2] == "worktree")
                result.out = "worktree " + main + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/main\n\n"
                             + "worktree " + feature + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/feat/x\n\n";
            else if (args.size() > 2 && args[2] == "rev-parse")
                result.exitCode = 1;
            else
                result.out = "0\n";
            return result;
        });
        f.open(link);
        QVERIFY(f.settle());
        QCOMPARE(f.worktree->path(), feature); // not the main checkout
        QVERIFY(!f.worktree->isMain());
    }
    void aPickMadeForOneFolderDoesNotSurviveReactivatingTheSessionInAnotherFolder() {
        Fixture f;
        f.open(kRepo, "s1");
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        f.open(kRepo, "s2"); // another session in front meanwhile
        QVERIFY(QTest::qWaitFor([&] { return f.worktree->path() == kRepo && !f.worktree->loading(); }));
        f.open(kRepo + "/apps/web", "s1"); // s1 comes back, having moved
        QVERIFY(QTest::qWaitFor([&] { return f.worktree->path() == kRepo && !f.worktree->loading(); }));
    }

    void aPickMadeForAFolderSurvivesReactivatingTheSessionInTheSameFolder() {
        Fixture f;
        f.open(kRepo, "s1");
        QVERIFY(f.settle());
        f.worktree->chooseWorktree(kFeature);
        f.open(kRepo, "s2");
        QVERIFY(QTest::qWaitFor([&] { return f.worktree->path() == kRepo && !f.worktree->loading(); }));
        f.open(kRepo, "s1");
        QVERIFY(QTest::qWaitFor([&] { return f.worktree->path() == kFeature && !f.worktree->loading(); }));
    }
};

QTEST_MAIN(ClaudeWorktreeTests)
#include "claudeworktree_tests.moc"

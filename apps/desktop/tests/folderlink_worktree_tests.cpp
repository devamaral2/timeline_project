#include <QQuickItem>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kByName = "/repos/Casa"; // what the search by name finds

// A git that answers `worktree list` for any folder it is asked in: the main checkout is that folder.
ProcessResult tinyGit(const QString &program, const QStringList &args, const QString &) {
    ProcessResult result;
    result.exitCode = 0;
    if (program == "git" && args.size() > 2 && args[0] == "-C" && args[2] == "worktree")
        result.out = "worktree " + args[1] + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/main\n\n";
    else if (program == "git" && args.size() > 2 && args[2] == "rev-parse")
        result.exitCode = 1;
    return result;
}

} // namespace

// The Worktree and Commits panels find the repository of a project through its folder link first
// (ticket 286), and by the project's name under the project folders only after that.
class FolderLinkWorktreeTests : public QObject {
    Q_OBJECT

    struct Window {
        Harness h;
        QString linked;
        explicit Window() {
            linked = h.dir.filePath("elsewhere/casa-app");
            QDir().mkpath(linked);
            // The fake computer: the folder by name, and the linked one, both repositories.
            h.runner.setDir(kByName, {});
            h.runner.setExists(kByName + "/.git");
            h.runner.setDir(linked, {});
            h.runner.setExists(linked + "/.git");
            h.runner.setHandler(tinyGit);
            QVERIFY(h.load());
            QVERIFY(h.signIn());
        }
        void open() { h.workspace.setActiveConversation("c1", "Casa", false, "01PROJCASA"); }
        bool settle() {
            return QTest::qWaitFor([this] { return h.worktree.available() || !h.worktree.errorCode().isEmpty(); })
                   && QTest::qWaitFor([this] { return !h.worktree.loading(); });
        }
    };

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theLinkedFolderIsTheRepositoryEvenWhenAFolderNamedLikeTheProjectExists() {
        Window w;
        QVERIFY(w.h.folderLinks.link("01PROJCASA", w.linked));
        w.open();
        QVERIFY(w.settle());
        QCOMPARE(w.h.worktree.repoPath(), w.linked);
        QCOMPARE(w.h.worktree.path(), w.linked);
        // The panels read the same worktree.
        w.h.workspace.openTool("worktree");
        QTRY_COMPARE(w.h.find("worktreePath") ? w.h.find("worktreePath")->property("text").toString() : QString(), w.linked);
        QVERIFY_NO_QML_WARNINGS(w.h);
    }

    void withoutALinkTheRepositoryIsFoundByNameAsBefore() {
        Window w;
        w.open();
        QVERIFY(w.settle());
        QCOMPARE(w.h.worktree.repoPath(), kByName);
    }

    void linkingAndUnlinkingMovesThePanelsWithoutReopeningTheConversation() {
        Window w;
        w.open();
        QVERIFY(w.settle());
        QCOMPARE(w.h.worktree.repoPath(), kByName);
        QVERIFY(w.h.folderLinks.link("01PROJCASA", w.linked));
        QTRY_COMPARE(w.h.worktree.repoPath(), w.linked);
        w.h.folderLinks.unlink("01PROJCASA");
        QTRY_COMPARE(w.h.worktree.repoPath(), kByName);
    }

    void aLinkedFolderThatIsNotThereFallsBackToTheSearchByName() {
        Window w;
        const QString gone = w.h.dir.filePath("elsewhere/gone");
        QDir().mkpath(gone);
        QVERIFY(w.h.folderLinks.link("01PROJCASA", gone)); // exists on this disk, not on the (fake) runner's computer
        w.open();
        QVERIFY(w.settle());
        QCOMPARE(w.h.worktree.repoPath(), kByName);
    }

    void aLinkedFolderThatIsNotARepositoryFallsBackToTheSearchByName() {
        Window w;
        const QString plain = w.h.dir.filePath("elsewhere/plain");
        QDir().mkpath(plain);
        w.h.runner.setDir(plain, {});
        w.h.runner.setHandler([](const QString &program, const QStringList &args, const QString &dir) {
            if (args.size() > 2 && args[0] == "-C" && args[1].endsWith("/plain") && args[2] == "worktree") {
                ProcessResult failed;
                failed.exitCode = 128;
                failed.err = "fatal: not a git repository";
                return failed;
            }
            return tinyGit(program, args, dir);
        });
        QVERIFY(w.h.folderLinks.link("01PROJCASA", plain));
        w.open();
        QVERIFY(w.settle());
        QCOMPARE(w.h.worktree.repoPath(), kByName);
    }
};

QTEST_MAIN(FolderLinkWorktreeTests)
#include "folderlink_worktree_tests.moc"

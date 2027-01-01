#include <QClipboard>
#include <QDir>
#include <QFile>
#include <QGuiApplication>
#include <QProcess>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "fakerunner.h"
#include "filetree.h"
#include "preview.h"
#include "processrunner.h"
#include "terminal.h"
#include "testsupport.h"
#include "workspace.h"
#include "worktree.h"

using testsupport::Harness;

namespace {

const QString kRepo = "/repos/proj";

DirEntry dir(const QString &name) {
    return {name, true, false, 0};
}
DirEntry file(const QString &name, qint64 size = 10) {
    return {name, false, false, size};
}

int rowOf(const FileTree &tree, const QString &name) {
    for (int row = 0; row < tree.rowCount(); ++row)
        if (tree.data(tree.index(row), FileTree::NameRole).toString() == name)
            return row;
    return -1;
}
QStringList names(const FileTree &tree) {
    QStringList found;
    for (int row = 0; row < tree.rowCount(); ++row)
        found << tree.data(tree.index(row), FileTree::NameRole).toString();
    return found;
}
QString mark(const FileTree &tree, const QString &name) {
    return tree.data(tree.index(rowOf(tree, name)), FileTree::GitRole).toString();
}

// What the terminal shows, one "kind:text" per line.
QStringList transcript(const Terminal &terminal) {
    QStringList lines;
    for (int row = 0; row < terminal.rowCount(); ++row)
        lines << terminal.data(terminal.index(row), Terminal::KindRole).toString() + ":"
                     + terminal.data(terminal.index(row), Terminal::TextRole).toString();
    return lines;
}

// A process counts as gone once it is a zombie (Z, nobody reaped it yet) or is being reaped (X).
bool alive(qint64 pid) {
    QFile stat(QString("/proc/%1/stat").arg(pid));
    if (!stat.open(QIODevice::ReadOnly))
        return false;
    const QByteArray text = stat.readAll();
    const qsizetype close = text.lastIndexOf(')');
    const QByteArray state = text.mid(close + 2, 1);
    return close > 0 && state != "Z" && state != "X";
}

void git(const QString &dirPath, const QStringList &args) {
    QProcess process;
    process.setWorkingDirectory(dirPath);
    process.start("git", args);
    process.waitForFinished(20000);
    if (process.exitCode() != 0)
        qWarning("git %s failed: %s", qPrintable(args.join(' ')), qPrintable(QString::fromUtf8(process.readAllStandardError())));
}

// A real repository: README.md and src/main.cpp committed, then README.md
// changed, src/added.cpp added, src/new.cpp and scratch/ untracked, and the
// folders the tree never lists.
void makeRepository(const QString &root) {
    QDir().mkpath(root + "/src");
    QDir().mkpath(root + "/docs/deep");
    QDir().mkpath(root + "/node_modules/pkg");
    QDir().mkpath(root + "/build");
    QDir().mkpath(root + "/.data");
    QDir().mkpath(root + "/scratch");
    testsupport::write(root + "/README.md", "# Title\n");
    testsupport::write(root + "/src/main.cpp", "int main() { return 0; }\n");
    testsupport::write(root + "/docs/deep/note.txt", "deep\n");
    git(root, {"init", "-q", "-b", "main"});
    git(root, {"add", "-A"});
    git(root, {"commit", "-q", "-m", "first"});
    testsupport::write(root + "/README.md", "# Title\nmore\n");
    testsupport::write(root + "/src/added.cpp", "// added\n");
    git(root, {"add", "src/added.cpp"});
    testsupport::write(root + "/src/new.cpp", "// new\n");
    testsupport::write(root + "/scratch/tmp.txt", "x\n");
    testsupport::write(root + "/node_modules/pkg/index.js", "x\n");
    testsupport::write(root + "/build/out.o", "x\n");
    testsupport::write(root + "/.data/api.sqlite", "x\n");
}

// A worktree for the window tests: repository /repos/proj with a fake git that
// answers `status` with the given porcelain text.
void seedWorktree(FakeLocalRunner &runner, const QString &status = {}) {
    runner.setDir(kRepo, {});
    runner.setExists(kRepo + "/.git");
    runner.setHandler([status](const QString &, const QStringList &args, const QString &) {
        ProcessResult result;
        result.exitCode = 0;
        if (args.size() < 3 || args[0] != "-C")
            return result;
        const QString verb = args[2];
        if (verb == "worktree")
            result.out = "worktree /repos/proj\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/main\n\n";
        else if (verb == "rev-parse")
            result.exitCode = 1;
        else if (verb == "rev-list")
            result.out = "0\n";
        else if (verb == "status")
            result.out = status;
        return result;
    });
}

void seedFiles(FakeLocalRunner &runner) {
    runner.setDir(kRepo, {dir("src"), dir("node_modules"), file("README.md"), file("logo.png")});
    runner.setDir(kRepo + "/src", {dir("inner"), file("main.cpp")});
    runner.setDir(kRepo + "/src/inner", {file("deep.txt")});
    runner.setFile(kRepo + "/README.md", "# Proj\nline two\n");
    runner.setFile(kRepo + "/src/main.cpp", "int main() {}\n");
    runner.setFile(kRepo + "/logo.png", QString("PNG") + QChar(0) + "data");
}

} // namespace

class ToolsTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() {
        // The real-repository tests must not depend on the developer's git setup.
        qputenv("GIT_CONFIG_GLOBAL", "/dev/null");
        qputenv("GIT_CONFIG_NOSYSTEM", "1");
        qputenv("GIT_AUTHOR_NAME", "Test");
        qputenv("GIT_AUTHOR_EMAIL", "test@example.com");
        qputenv("GIT_COMMITTER_NAME", "Test");
        qputenv("GIT_COMMITTER_EMAIL", "test@example.com");
    }

    // ---- the file tree, on a real folder ----

    void theTreeListsAFolderLazilyAndNeverShowsTheNoise() {
        QTemporaryDir temp;
        makeRepository(temp.path());
        ProcessRunner runner;
        FileTree tree(&runner, nullptr);
        tree.setRoot(temp.path());
        QTRY_VERIFY(!tree.loading());
        // Folders first; .git, node_modules, build and .data are skipped.
        QCOMPARE(names(tree), (QStringList{"docs", "scratch", "src", "README.md"}));
        QCOMPARE(tree.data(tree.index(0), FileTree::DepthRole).toInt(), 0);

        // A folder is read from disk only when it is opened.
        tree.toggle(rowOf(tree, "src"));
        QTRY_VERIFY(rowOf(tree, "main.cpp") >= 0);
        QCOMPARE(names(tree), (QStringList{"docs", "scratch", "src", "added.cpp", "main.cpp", "new.cpp", "README.md"}));
        QCOMPARE(tree.data(tree.index(rowOf(tree, "main.cpp")), FileTree::DepthRole).toInt(), 1);
        QVERIFY(rowOf(tree, "deep") < 0);
        QVERIFY(rowOf(tree, "note.txt") < 0);

        // Closing removes just its rows; opening again keeps what was open inside.
        tree.toggle(rowOf(tree, "docs"));
        QTRY_VERIFY(rowOf(tree, "deep") >= 0);
        tree.toggle(rowOf(tree, "deep"));
        QTRY_VERIFY(rowOf(tree, "note.txt") >= 0);
        tree.toggle(rowOf(tree, "docs"));
        QVERIFY(rowOf(tree, "deep") < 0 && rowOf(tree, "note.txt") < 0);
        tree.toggle(rowOf(tree, "docs"));
        QVERIFY(rowOf(tree, "note.txt") >= 0);
    }

    void gitMarksShowAddedModifiedAndUntracked() {
        QTemporaryDir temp;
        makeRepository(temp.path());
        ProcessRunner runner;
        FileTree tree(&runner, nullptr);
        QSignalSpy gitSpy(&tree, &FileTree::gitChanged);
        tree.setRoot(temp.path());
        QTRY_VERIFY(tree.gitAvailable());
        QTRY_VERIFY(rowOf(tree, "README.md") >= 0);
        QCOMPARE(mark(tree, "README.md"), QString("M"));
        QCOMPARE(mark(tree, "scratch"), QString("?"));
        QVERIFY(tree.data(tree.index(rowOf(tree, "src")), FileTree::GitInsideRole).toBool());
        QVERIFY(!tree.data(tree.index(rowOf(tree, "docs")), FileTree::GitInsideRole).toBool());
        tree.toggle(rowOf(tree, "src"));
        QTRY_VERIFY(rowOf(tree, "added.cpp") >= 0);
        QCOMPARE(mark(tree, "added.cpp"), QString("A"));
        QCOMPARE(mark(tree, "new.cpp"), QString("?"));
        QCOMPARE(mark(tree, "main.cpp"), QString());
        // A file inside an untracked folder is untracked too.
        tree.toggle(rowOf(tree, "scratch"));
        QTRY_VERIFY(rowOf(tree, "tmp.txt") >= 0);
        QCOMPARE(mark(tree, "tmp.txt"), QString("?"));
        // Four above, plus node_modules/, build/ and .data/ (no .gitignore here).
        QCOMPARE(tree.changedCount(), 7);
    }

    void aFolderThatIsNotAGitWorkTreeHasNoMarks() {
        QTemporaryDir temp;
        testsupport::write(temp.filePath("a.txt"), "a");
        ProcessRunner runner;
        FileTree tree(&runner, nullptr);
        tree.setRoot(temp.path());
        QTRY_VERIFY(rowOf(tree, "a.txt") >= 0);
        QTest::qWait(300);
        QVERIFY(!tree.gitAvailable());
        QCOMPARE(mark(tree, "a.txt"), QString());
    }

    void selectingAFileShowsItsTextAndABinaryOneIsRefused() {
        QTemporaryDir temp;
        testsupport::write(temp.filePath("a.txt"), "first\nsecond\r\nthird\n");
        testsupport::write(temp.filePath("blob.bin"), QByteArray("\x89PNG\0\1\2\3", 8));
        testsupport::write(temp.filePath("empty.txt"), "");
        QByteArray big;
        for (int i = 0; i < 20000; ++i)
            big += "line number " + QByteArray::number(i) + "\n";
        testsupport::write(temp.filePath("big.txt"), big);
        ProcessRunner runner;
        FileTree tree(&runner, nullptr);
        tree.setRoot(temp.path());
        QTRY_VERIFY(rowOf(tree, "a.txt") >= 0);

        tree.select(rowOf(tree, "a.txt"));
        QCOMPARE(tree.previewState(), QString("loading"));
        QTRY_COMPARE(tree.previewState(), QString("text"));
        QCOMPARE(tree.previewLines(), (QStringList{"first", "second", "third"}));
        QCOMPARE(tree.selectedRelative(), QString("a.txt"));
        QVERIFY(!tree.previewTruncated());

        tree.select(rowOf(tree, "blob.bin"));
        QTRY_COMPARE(tree.previewState(), QString("binary"));
        QVERIFY(tree.previewLines().isEmpty());

        tree.select(rowOf(tree, "empty.txt"));
        QTRY_COMPARE(tree.previewState(), QString("empty"));

        tree.select(rowOf(tree, "big.txt"));
        QTRY_COMPARE(tree.previewState(), QString("text"));
        QVERIFY(tree.previewTruncated());
        QVERIFY(tree.previewLines().size() <= FileTree::kMaxPreviewLines);
        QVERIFY(tree.previewLines().first().startsWith("line number 0"));

        tree.clearSelection();
        QCOMPARE(tree.previewState(), QString("none"));
        QCOMPARE(tree.selectedPath(), QString());
    }

    // ---- the file tree, on the fake runner ----

    void aClosedFolderIsNeverListedAndLoadingShows() {
        FakeLocalRunner runner;
        seedFiles(runner);
        FileTree tree(&runner, nullptr);
        runner.holdReplies(true);
        tree.setRoot(kRepo);
        QVERIFY(tree.loading());
        QCOMPARE(tree.rowCount(), 0);
        runner.holdReplies(false);
        QTRY_VERIFY(!tree.loading());
        QCOMPARE(names(tree), (QStringList{"src", "README.md", "logo.png"}));
        QCOMPARE(runner.callCount("listDir"), 1);
        // The root is read once; opening a folder reads that folder only.
        tree.toggle(rowOf(tree, "src"));
        QVERIFY(tree.data(tree.index(rowOf(tree, "src")), FileTree::ExpandedRole).toBool());
        QTRY_VERIFY(rowOf(tree, "inner") >= 0);
        QCOMPARE(runner.callCount("listDir"), 2);
        QCOMPARE(runner.callCount("listDir", kRepo + "/src/inner"), 0);
    }

    void aLateAnswerAfterTheRootChangesOrAnotherFileIsSelectedIsDropped() {
        FakeLocalRunner runner;
        seedFiles(runner);
        runner.setDir("/other", {file("o.txt")});
        FileTree tree(&runner, nullptr);
        tree.setRoot(kRepo);
        QTRY_VERIFY(!tree.loading());
        runner.holdReplies(true);
        tree.select(rowOf(tree, "README.md"));
        tree.select(rowOf(tree, "logo.png"));
        runner.holdReplies(false);
        QTRY_COMPARE(tree.previewState(), QString("binary"));
        QTest::qWait(50);
        QCOMPARE(tree.previewState(), QString("binary"));
        QCOMPARE(tree.selectedPath(), kRepo + "/logo.png");

        runner.holdReplies(true);
        tree.toggle(rowOf(tree, "src"));
        tree.setRoot("/other");
        runner.holdReplies(false);
        QTRY_VERIFY(rowOf(tree, "o.txt") >= 0);
        QTest::qWait(50);
        QCOMPARE(names(tree), (QStringList{"o.txt"}));
        // Another folder forgets the selection.
        QCOMPARE(tree.selectedPath(), QString());
        QCOMPARE(tree.previewState(), QString("none"));
    }

    void refreshReadsAgainAndKeepsTheOpenFoldersAndTheSelection() {
        FakeLocalRunner runner;
        seedFiles(runner);
        FileTree tree(&runner, nullptr);
        tree.setRoot(kRepo);
        QTRY_VERIFY(!tree.loading());
        tree.toggle(rowOf(tree, "src"));
        QTRY_VERIFY(rowOf(tree, "main.cpp") >= 0);
        tree.select(rowOf(tree, "main.cpp"));
        QTRY_COMPARE(tree.previewState(), QString("text"));
        runner.setDir(kRepo + "/src", {file("main.cpp"), file("extra.cpp")});
        tree.refresh();
        QTRY_VERIFY(rowOf(tree, "extra.cpp") >= 0);
        QVERIFY(rowOf(tree, "main.cpp") >= 0);
        QCOMPARE(tree.selectedPath(), kRepo + "/src/main.cpp");
        QTRY_COMPARE(tree.previewState(), QString("text"));
    }

    void anUnreadableRootIsReported() {
        FakeLocalRunner runner;
        FileTree tree(&runner, nullptr);
        tree.setRoot("/nope");
        QTRY_VERIFY(!tree.loading());
        QVERIFY(!tree.error().isEmpty());
        QCOMPARE(tree.rowCount(), 0);
    }

    // ---- the terminal, on a real shell ----

    void aCommandRunsInTheFolderAndItsOutputErrorAndExitCodeArrive() {
        QTemporaryDir temp;
        ProcessRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd(temp.path());
        QSignalSpy running(&terminal, &Terminal::runningChanged);
        QVERIFY(terminal.run("pwd; echo to-err >&2; exit 3"));
        QVERIFY(terminal.running());
        QVERIFY(!terminal.run("echo second")); // one command at a time
        QTRY_VERIFY(!terminal.running());
        const QStringList lines = transcript(terminal);
        QCOMPARE(lines.first(), QString("cmd:pwd; echo to-err >&2; exit 3"));
        QVERIFY2(lines.contains("out:" + QDir(temp.path()).canonicalPath()), qPrintable(lines.join('|')));
        QVERIFY2(lines.contains("err:to-err"), qPrintable(lines.join('|')));
        QCOMPARE(lines.last(), QString("exit:3"));
        QCOMPARE(terminal.data(terminal.index(terminal.rowCount() - 1), Terminal::CodeRole).toInt(), 3);
        QVERIFY(running.count() >= 2);
    }

    void outputArrivesWhileTheCommandIsStillRunning() {
        QTemporaryDir temp;
        ProcessRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd(temp.path());
        QVERIFY(terminal.run("echo early; sleep 30"));
        QTRY_VERIFY(transcript(terminal).contains("out:early"));
        QVERIFY(terminal.running());
        terminal.stop();
        QTRY_VERIFY(!terminal.running());
        QCOMPARE(transcript(terminal).last(), QString("stopped:"));
    }

    void stoppingKillsTheWholeProcessGroupSoNothingIsLeftBehind() {
        QTemporaryDir temp;
        ProcessRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd(temp.path());
        // The shell starts a child and waits for it: killing only the shell
        // would leave `sleep` running.
        QVERIFY(terminal.run("sleep 30 & echo $! > child.pid; wait"));
        QTRY_VERIFY(QFileInfo(temp.filePath("child.pid")).size() > 0);
        QFile pidFile(temp.filePath("child.pid"));
        QVERIFY(pidFile.open(QIODevice::ReadOnly));
        const qint64 pid = pidFile.readAll().trimmed().toLongLong();
        QVERIFY(pid > 1);
        QVERIFY(alive(pid));
        terminal.stop();
        QVERIFY(terminal.stopping());
        QTRY_VERIFY_WITH_TIMEOUT(!terminal.running(), 8000);
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 8000);
    }

    void destroyingTheTerminalKillsWhatRuns() {
        QTemporaryDir temp;
        ProcessRunner runner;
        qint64 pid = 0;
        {
            Terminal terminal(&runner, nullptr, nullptr);
            terminal.setCwd(temp.path());
            QVERIFY(terminal.run("sleep 30 & echo $! > child.pid; wait"));
            QTRY_VERIFY(QFileInfo(temp.filePath("child.pid")).size() > 0);
            QFile pidFile(temp.filePath("child.pid"));
            QVERIFY(pidFile.open(QIODevice::ReadOnly));
            pid = pidFile.readAll().trimmed().toLongLong();
            QVERIFY(alive(pid));
        }
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 8000);
    }

    void destroyingTheRunnerUnderARunningProgramReportsNothingAndKillsIt() {
        QTemporaryDir temp;
        qint64 pid = 0;
        int ends = 0;
        {
            ProcessRunner runner;
            RunningProcess *process = runner.start("bash", {"-lc", "sleep 30 & echo $! > child.pid; wait"}, temp.path());
            connect(process, &RunningProcess::finished, this, [&ends] { ++ends; });
            QTRY_VERIFY(QFileInfo(temp.filePath("child.pid")).size() > 0);
            QFile pidFile(temp.filePath("child.pid"));
            QVERIFY(pidFile.open(QIODevice::ReadOnly));
            pid = pidFile.readAll().trimmed().toLongLong();
            QVERIFY(alive(pid));
        }
        QCOMPARE(ends, 0);
        QTRY_VERIFY_WITH_TIMEOUT(!alive(pid), 8000);
    }

    // ---- the terminal, on the fake runner ----

    void aCommandStartsBashInTheWorktreeFolderAndStreamsItsLines() {
        FakeLocalRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        QVERIFY(!terminal.run("ls")); // no folder, nothing runs
        terminal.setCwd("/repos/proj");
        QVERIFY(!terminal.run("   "));
        QVERIFY(terminal.run("  git status  "));
        QCOMPARE(runner.calls().size(), 1);
        QCOMPARE(runner.calls().first().kind, QString("start"));
        QCOMPARE(runner.calls().first().program, QString("bash -lc git status"));
        QCOMPARE(runner.calls().first().workDir, QString("/repos/proj"));
        FakeRunningProcess *process = runner.processes().first();
        // Chunks do not follow lines; colours and rewrites are handled.
        process->emitOutput("On bra");
        process->emitOutput("nch main\n\x1b[32mclean\x1b[0m\nprogress 10%\rprogress 100%\n");
        process->emitOutput("oops\n", true);
        process->emitOutput("tail without newline");
        QCOMPARE(transcript(terminal), (QStringList{"cmd:git status", "out:On branch main", "out:clean", "out:progress 100%",
                                                    "err:oops", "out:tail without newline"}));
        process->finish(0);
        QVERIFY(!terminal.running());
        QCOMPARE(transcript(terminal).last(), QString("exit:0"));
    }

    void aFailedStartAndACrashAreShownAsErrors() {
        FakeLocalRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd("/repos/proj");
        QVERIFY(terminal.run("x"));
        runner.processes().first()->finish(-1, "failed to start");
        QCOMPARE(transcript(terminal).last(), QString("error:failed to start"));
        QVERIFY(!terminal.running());
        QVERIFY(terminal.run("y")); // runs again after an end
    }

    void stopAsksTheProcessToEndAndTheEndIsShownAsStopped() {
        FakeLocalRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd("/repos/proj");
        QVERIFY(terminal.run("sleep 100"));
        FakeRunningProcess *process = runner.processes().first();
        terminal.stop();
        QVERIFY(process->killed);
        QVERIFY(terminal.stopping());
        QVERIFY(terminal.running()); // until it really ends
        process->finish(-1, "crashed or killed");
        QVERIFY(!terminal.running());
        QCOMPARE(transcript(terminal).last(), QString("stopped:"));
    }

    void aLineTypedWhileRunningGoesToTheCommandsInput() {
        FakeLocalRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd("/repos/proj");
        QVERIFY(terminal.run("read x"));
        QVERIFY(terminal.submit("42"));
        QCOMPARE(runner.processes().first()->written, QByteArray("42\n"));
        QCOMPARE(transcript(terminal).last(), QString("in:42"));
    }

    void historyWalksTheCommandsWithUpAndDown() {
        FakeLocalRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd("/repos/proj");
        QCOMPARE(terminal.historyUp("draft"), QString("draft")); // nothing yet
        for (const char *command : {"one", "two", "two", "three"}) {
            QVERIFY(terminal.submit(command));
            runner.processes().last()->finish(0);
        }
        QCOMPARE(terminal.history(), (QStringList{"one", "two", "three"}));
        QCOMPARE(terminal.historyUp("half typed"), QString("three"));
        QCOMPARE(terminal.historyUp("x"), QString("two"));
        QCOMPARE(terminal.historyUp("x"), QString("one"));
        QCOMPARE(terminal.historyUp("x"), QString("one"));
        QCOMPARE(terminal.historyDown(), QString("two"));
        QCOMPARE(terminal.historyDown(), QString("three"));
        QCOMPARE(terminal.historyDown(), QString("half typed"));
        QCOMPARE(terminal.historyDown(), QString("half typed"));
    }

    void clearEmptiesTheTranscriptButNotTheHistory() {
        FakeLocalRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd("/repos/proj");
        QVERIFY(terminal.submit("echo a"));
        runner.processes().first()->finish(0);
        QVERIFY(terminal.rowCount() > 0);
        QVERIFY(terminal.submit("clear"));
        QCOMPARE(terminal.rowCount(), 0);
        QCOMPARE(terminal.history(), (QStringList{"echo a"}));
    }

    void theTranscriptIsCapped() {
        FakeLocalRunner runner;
        Terminal terminal(&runner, nullptr, nullptr);
        terminal.setCwd("/repos/proj");
        QVERIFY(terminal.run("spam"));
        QString burst;
        for (int i = 0; i < Terminal::kMaxLines + 300; ++i)
            burst += QString("line %1\n").arg(i);
        runner.processes().first()->emitOutput(burst);
        QVERIFY(terminal.rowCount() <= Terminal::kMaxLines);
        QVERIFY(transcript(terminal).last().endsWith(QString("line %1").arg(Terminal::kMaxLines + 299)));
    }

    void closingThePanelStopsTheCommandAndAnotherFolderStartsOver() {
        FakeLocalRunner runner;
        Workspace workspace;
        Terminal terminal(&runner, nullptr, &workspace);
        terminal.setCwd("/repos/proj");
        workspace.openTool("terminal");
        QVERIFY(terminal.run("sleep 100"));
        FakeRunningProcess *process = runner.processes().first();
        workspace.openTool("browser"); // another panel: the terminal is closed
        QVERIFY(process->killed);
        process->finish(-1, "crashed or killed");

        QVERIFY(terminal.run("sleep 100"));
        FakeRunningProcess *second = runner.processes().last();
        workspace.closeTool();
        QVERIFY(second->killed);
        second->finish(-1);

        QVERIFY(terminal.run("sleep 100"));
        FakeRunningProcess *third = runner.processes().last();
        terminal.setCwd("/repos/other");
        QVERIFY(third->killed);
        QVERIFY(!terminal.running());
        QCOMPARE(terminal.rowCount(), 0);
        QCOMPARE(terminal.cwd(), QString("/repos/other"));
    }

    // ---- the browser preview ----

    void thePreviewProbesItsAddressAndTheActionsWork() {
        FakeLocalRunner runner;
        Workspace workspace;
        QTemporaryDir temp;
        QSettings settings(temp.filePath("s.ini"), QSettings::IniFormat);
        runner.setDir(kRepo, {});
        runner.setExists(kRepo + "/.git");
        runner.setFile(kRepo + "/.env.local", "WORKTREE_SLUG=feat\n");
        seedWorktree(runner);
        Worktree worktree(&runner, &workspace, &settings, {"/repos"});
        worktree.setPolling(false);
        worktree.setProbe([](const QUrl &, std::function<void(bool)> done) { done(false); });
        Preview preview(&worktree);
        QCOMPARE(preview.state(), QString("none"));
        QVERIFY(!preview.copyAddress());
        QVERIFY(!preview.openExternal());

        bool answers = true;
        QStringList probed;
        preview.setProbe([&](const QUrl &url, std::function<void(bool)> done) {
            probed << url.toString();
            QTimer::singleShot(0, [done, answers] { done(answers); });
        });
        QList<QUrl> opened;
        preview.setOpener([&](const QUrl &url) {
            opened << url;
            return true;
        });
        workspace.setActiveConversation("c1", "proj", false);
        QTRY_VERIFY(!preview.url().isEmpty());
        const QString url = preview.url();
        QVERIFY(url.endsWith(".braid.local:8443") || url.contains("braid.local"));
        QTRY_COMPARE(preview.state(), QString("reachable"));
        QVERIFY(probed.contains(url));

        answers = false;
        preview.reload();
        QCOMPARE(preview.state(), QString("checking"));
        QTRY_COMPARE(preview.state(), QString("unreachable"));

        QStringList copied;
        preview.setCopier([&](const QString &text) { copied << text; });
        QVERIFY(preview.copyAddress());
        QCOMPARE(copied, (QStringList{url}));
        QVERIFY(preview.openExternal());
        QCOMPARE(opened, (QList<QUrl>{QUrl(url)}));
    }

    // ---- the panels in the real window ----

    void altOneToFourToggleTheirPanels() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        const struct {
            Qt::Key key;
            const char *tool;
            const char *panel;
        } panels[] = {{Qt::Key_1, "files", "filesPanel"},
                      {Qt::Key_2, "artifacts", "artifactsPanel"},
                      {Qt::Key_3, "browser", "browserPanel"},
                      {Qt::Key_4, "terminal", "terminalPanel"}};
        for (const auto &panel : panels) {
            h.key(panel.key, Qt::AltModifier);
            QCOMPARE(h.workspace.drawerTool(), QString(panel.tool));
            QTRY_VERIFY2(h.shown("contextDrawer"), panel.tool);
            QTRY_VERIFY2(h.shown(panel.panel), panel.panel);
            h.key(panel.key, Qt::AltModifier);
            QCOMPARE(h.workspace.drawerTool(), QString());
            QTRY_VERIFY2(!h.shown(panel.panel), panel.panel);
        }
        // Another panel takes the place of the open one.
        h.key(Qt::Key_1, Qt::AltModifier);
        h.key(Qt::Key_4, Qt::AltModifier);
        QCOMPARE(h.workspace.drawerTool(), QString("terminal"));
        QTRY_VERIFY(h.shown("terminalPanel"));
        QTRY_VERIFY(!h.shown("filesPanel"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void chatReferencesToFilesAndTerminalOpenTheirPanels() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.openTool("terminal");
        QTRY_VERIFY(h.shown("terminalPanel"));
        h.workspace.openTool("files");
        QTRY_VERIFY(h.shown("filesPanel"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void withoutAWorktreeThePanelsSayWhy() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "no-such-project", false);
        for (const char *tool : {"files", "terminal", "browser"}) {
            h.workspace.openTool(tool);
            const QString name = QString(tool) == "files" ? "filesUnavailable"
                                 : QString(tool) == "terminal" ? "terminalUnavailable" : "browserUnavailable";
            QTRY_VERIFY2(h.shown(name), tool);
            QTRY_VERIFY2(!h.find(name + "Reason")->property("text").toString().isEmpty(), tool);
        }
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theFilesPanelBrowsesTheTreeMarksGitAndPreviewsAFile() {
        Harness h;
        seedWorktree(h.runner, QString(" M README.md") + QChar(0) + "?? src/inner/" + QChar(0));
        seedFiles(h.runner);
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.key(Qt::Key_1, Qt::AltModifier);
        QTRY_VERIFY(h.shown("fileRow:README.md"));
        QVERIFY(h.shown("fileRow:src"));
        QVERIFY(!h.find("fileRow:node_modules"));
        QTRY_COMPARE(h.find("fileMark:README.md")->property("text").toString(), QString("M"));
        QTRY_COMPARE(h.find("filesChanged")->property("text").toString(), QString("2 changed"));
        QVERIFY(h.shown("fileInside:src"));

        QTRY_VERIFY(h.find("contextDrawer")->width() > 300);
        h.click(h.find("fileRow:src"));
        QTRY_VERIFY(h.shown("fileRow:main.cpp"));
        QVERIFY(!h.shown("fileInside:src")); // the dot gives way once open
        QTRY_VERIFY(h.shown("fileMark:inner"));
        QCOMPARE(h.find("fileMark:inner")->property("text").toString(), QString("?"));
        h.click(h.find("fileRow:main.cpp"));
        QTRY_VERIFY(h.shown("filePreview"));
        QCOMPARE(h.find("filePreviewName")->property("text").toString(), QString("src/main.cpp"));
        QTRY_VERIFY(h.shown("filePreviewLines"));
        QTRY_COMPARE(h.files.previewLines(), (QStringList{"int main() {}"}));

        h.click(h.find("fileRow:logo.png"));
        QTRY_VERIFY(h.shown("filePreviewNote"));
        QTRY_VERIFY(h.find("filePreviewNote")->property("text").toString().contains("Binary"));

        h.click(h.find("filePreviewClose"));
        QTRY_VERIFY(!h.shown("filePreview"));
        // Esc closes the panel.
        h.key(Qt::Key_Escape);
        QCOMPARE(h.workspace.drawerTool(), QString());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theTerminalPanelRunsACommandAndTheFieldCountsAsTyping() {
        Harness h;
        seedWorktree(h.runner);
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.key(Qt::Key_4, Qt::AltModifier);
        QTRY_VERIFY(h.shown("terminalInput"));
        QTRY_VERIFY(h.find("terminalInput")->property("activeFocus").toBool());
        QTRY_COMPARE(h.find("terminalCwd")->property("text").toString(), QString("bash · /repos/proj"));

        // `?` is a letter here: it lands in the field and opens nothing.
        h.type("echo ?");
        QCOMPARE(h.find("terminalInput")->property("text").toString(), QString("echo ?"));
        QVERIFY(!h.workspace.shortcutsOpen());
        // `]` too; the right bar stays as it is.
        h.type("]");
        QVERIFY(!h.workspace.rightBarCollapsed());
        // F1 and Ctrl+? still work while typing.
        h.key(Qt::Key_F1);
        QVERIFY(h.workspace.shortcutsOpen());
        h.key(Qt::Key_Escape);
        QVERIFY(!h.workspace.shortcutsOpen());
        h.key(Qt::Key_Question, Qt::ControlModifier);
        QVERIFY(h.workspace.shortcutsOpen());
        h.key(Qt::Key_Escape);
        QCOMPARE(h.workspace.drawerTool(), QString("terminal")); // the overlay took that Esc

        h.key(Qt::Key_Backspace);
        h.key(Qt::Key_Backspace);
        h.type("hi");
        h.key(Qt::Key_Return);
        QCOMPARE(h.find("terminalInput")->property("text").toString(), QString());
        QCOMPARE(h.runner.callCount("start"), 1);
        QCOMPARE(h.runner.calls().last().program, QString("bash -lc echo hi"));
        QCOMPARE(h.runner.calls().last().workDir, QString("/repos/proj"));
        QTRY_VERIFY(h.shown("terminalStop"));

        FakeRunningProcess *process = h.runner.processes().first();
        process->emitOutput("hi\n");
        process->emitOutput("warn\n", true);
        QTRY_VERIFY(h.shown("terminalLine:out"));
        QTRY_VERIFY(h.shown("terminalLine:err"));
        QCOMPARE(h.find("terminalLine:out")->property("text").toString(), QString("hi"));
        QCOMPARE(h.find("terminalLine:err")->property("text").toString(), QString("warn"));
        QCOMPARE(h.find("terminalLine:cmd")->property("text").toString(), QString("$ echo hi"));

        // Ctrl+C in the field stops the command.
        h.key(Qt::Key_C, Qt::ControlModifier);
        QVERIFY(process->killed);
        process->finish(-1, "crashed or killed");
        QTRY_VERIFY(h.shown("terminalLine:stopped"));
        QTRY_VERIFY(!h.shown("terminalStop"));

        // Up brings the last command back.
        h.key(Qt::Key_Up);
        QCOMPARE(h.find("terminalInput")->property("text").toString(), QString("echo hi"));
        h.key(Qt::Key_Down);
        QCOMPARE(h.find("terminalInput")->property("text").toString(), QString());

        // A second command, then the exit code and the Stop button.
        h.type("exit 2");
        h.key(Qt::Key_Return);
        h.runner.processes().last()->finish(2);
        QTRY_VERIFY(h.shown("terminalLine:exit"));
        QVERIFY(h.find("terminalLine:exit")->property("text").toString().contains("2"));
        h.type("sleep 9");
        h.key(Qt::Key_Return);
        QTRY_VERIFY(h.shown("terminalStop"));
        FakeRunningProcess *third = h.runner.processes().last();
        QTRY_VERIFY(h.find("terminalStop")->width() > 10);
        h.click(h.find("terminalStop"));
        QVERIFY(third->killed);
        third->finish(-1);

        // Closing the panel ends a running command.
        h.type("sleep 9");
        h.key(Qt::Key_Return);
        FakeRunningProcess *fourth = h.runner.processes().last();
        h.key(Qt::Key_4, Qt::AltModifier);
        QVERIFY(fourth->killed);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theBrowserPanelShowsTheAddressAndItsActions() {
        Harness h;
        seedWorktree(h.runner);
        h.runner.setFile(kRepo + "/.env.local", "WORKTREE_SLUG=feat\n");
        h.preview.setProbe([](const QUrl &, std::function<void(bool)> done) { done(true); });
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.key(Qt::Key_3, Qt::AltModifier);
        QTRY_VERIFY(h.shown("browserUrl"));
        QTRY_VERIFY(h.find("browserUrl")->property("text").toString().contains("braid.local"));
        QTRY_COMPARE(h.find("browserState")->property("text").toString(), QString("The preview is answering"));

        // Clicks need the layout done: the panel has its width.
        QTRY_VERIFY(h.find("contextDrawer")->width() > 300);
        h.click(h.find("browserCopy"));
        QCOMPARE(h.copiedTexts, (QStringList{h.preview.url()}));
        QTRY_COMPARE(h.find("browserCopy")->property("text").toString(), QString("Copied"));

        h.click(h.find("browserOpen"));
        QCOMPARE(h.openedUrls, (QList<QUrl>{QUrl(h.preview.url())}));

        h.preview.setProbe([](const QUrl &, std::function<void(bool)> done) { done(false); });
        h.click(h.find("browserReload"));
        QTRY_COMPARE(h.find("browserState")->property("text").toString(), QString("The preview is not answering"));

        QVERIFY(!h.workspace.drawerExpanded());
        h.click(h.find("browserWidth"));
        QVERIFY(h.workspace.drawerExpanded());
        QTRY_VERIFY(!h.shown("chatStream"));
        h.click(h.find("browserWidth"));
        QVERIFY(!h.workspace.drawerExpanded());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    // ---- the page in the browser panel (Qt WebEngine) ----

    void embeddingIsWantedOnlyForARealWindowOutsideDemo() {
        // A normal start, with or without a platform set.
        QVERIFY(Preview::embedWanted({"candeia"}, ""));
        QVERIFY(Preview::embedWanted({"candeia"}, "wayland"));
        QVERIFY(Preview::embedWanted({"candeia"}, "xcb"));
        // The tests and `omarchy agent look` run offscreen: no Chromium there.
        QVERIFY(!Preview::embedWanted({"candeia"}, "offscreen"));
        QVERIFY(!Preview::embedWanted({"candeia"}, "Offscreen"));
        QVERIFY(!Preview::embedWanted({"candeia"}, "offscreen:fontconfig"));
        QVERIFY(!Preview::embedWanted({"candeia"}, "minimal"));
        // --demo shows made-up data and never starts it.
        QVERIFY(!Preview::embedWanted({"candeia", "--demo"}, ""));
        QVERIFY(!Preview::embedWanted({"candeia", "--demo", "--open-tool", "browser"}, "wayland"));
        // -platform on the command line wins over QT_QPA_PLATFORM, as in Qt.
        QVERIFY(!Preview::embedWanted({"candeia", "-platform", "offscreen"}, "wayland"));
        QVERIFY(!Preview::embedWanted({"candeia", "--platform=minimal"}, ""));
        QVERIFY(Preview::embedWanted({"candeia", "-platform", "wayland"}, "offscreen"));
        // Off until main.cpp says Qt WebEngine is running.
        FakeLocalRunner runner;
        Workspace workspace;
        QTemporaryDir temp;
        QSettings settings(temp.filePath("s.ini"), QSettings::IniFormat);
        Worktree worktree(&runner, &workspace, &settings, {"/repos"});
        worktree.setPolling(false);
        Preview preview(&worktree);
        QVERIFY(!preview.embedAvailable());
        preview.setEmbedAvailable(true);
        QVERIFY(preview.embedAvailable());
    }

    void withoutWebEngineTheBrowserPanelKeepsItsCardAndNeverMakesTheView() {
        Harness h;
        seedWorktree(h.runner);
        h.runner.setFile(kRepo + "/.env.local", "WORKTREE_SLUG=feat\n");
        h.preview.setProbe([](const QUrl &, std::function<void(bool)> done) { done(true); });
        QVERIFY(!h.preview.embedAvailable());
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setActiveConversation("c1", "proj", false);
        h.key(Qt::Key_3, Qt::AltModifier);
        QTRY_VERIFY(h.shown("browserUrl"));
        QTRY_COMPARE(h.find("browserState")->property("text").toString(), QString("The preview is answering"));
        QVERIFY(!h.preview.url().isEmpty());

        // The address is there, the loader is not: no WebEngine import was resolved.
        QQuickItem *loader = h.find("browserWebLoader");
        QVERIFY(loader);
        QVERIFY(!loader->property("active").toBool());
        QVERIFY(!loader->property("item").value<QObject *>());
        QVERIFY(!h.find("browserWebView"));
        QVERIFY(!h.find("browserPage"));
        QVERIFY(!h.find("browserPanel")->property("embedded").toBool());

        // The card and every action are still there, and Reload still works
        // with no page to reload.
        QVERIFY(h.shown("browserState"));
        QVERIFY(h.shown("browserHint"));
        QVERIFY(!h.find("browserHint")->property("text").toString().isEmpty());
        for (const char *name : {"browserReload", "browserCopy", "browserOpen", "browserWidth"})
            QVERIFY2(h.shown(name), name);
        QTRY_VERIFY(h.find("contextDrawer")->width() > 300);
        h.preview.setProbe([](const QUrl &, std::function<void(bool)> done) { done(false); });
        h.click(h.find("browserReload"));
        QTRY_COMPARE(h.find("browserState")->property("text").toString(), QString("The preview is not answering"));
        h.click(h.find("browserWidth"));
        QVERIFY(h.workspace.drawerExpanded());
        QVERIFY(!h.find("browserWebView"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    // ---- the shortcuts overlay ----

    void theOverlayOpensAndClosesWithTheQuestionMarkF1AndCtrlQuestionMark() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.type("?");
        QVERIFY(h.workspace.shortcutsOpen());
        QTRY_VERIFY(h.shown("shortcutsOverlay"));
        h.type("?");
        QVERIFY(!h.workspace.shortcutsOpen());
        QTRY_VERIFY(!h.shown("shortcutsOverlay"));
        h.key(Qt::Key_F1);
        QTRY_VERIFY(h.shown("shortcutsOverlay"));
        h.click(h.find("shortcutsClose"));
        QVERIFY(!h.workspace.shortcutsOpen());
        h.key(Qt::Key_Question, Qt::ControlModifier);
        QTRY_VERIFY(h.shown("shortcutsOverlay"));
        h.key(Qt::Key_Escape);
        QTRY_VERIFY(!h.shown("shortcutsOverlay"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theOverlayListsEveryShortcutOfTheApp() {
        Harness h;
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.setShortcutsOpen(true);
        QTRY_VERIFY(h.shown("shortcutsOverlay"));
        for (const char *keys : {"Ctrl + B", "Ctrl + Shift + A", "]", "Alt + T", "Ctrl + W", "Alt + 1", "Alt + 2", "Alt + 3",
                                 "Alt + 4", "Esc", "?", "F1", "Ctrl + ?", "Ctrl + C", "↑ / ↓", "Ctrl + Q", "/"})
            QVERIFY2(h.shown(QString("shortcut ") + keys), keys);
        QVERIFY_NO_QML_WARNINGS(h);
    }
};

QTEST_MAIN(ToolsTests)
#include "tools_tests.moc"

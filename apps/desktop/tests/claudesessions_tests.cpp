#include <QDirIterator>
#include <QProcess>
#include <memory>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "claudefake.h"
#include "claudesessions.h"
#include "workspace.h"

using testsupport::FakeClaudeFolder;

namespace {

const QString kPlain = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";   // two turns, cwd /home/user/project, branch HEAD
const QString kNamed = "14beab29-d5ca-4528-a459-bea882b5d1a5";   // custom title "Candeia test name"
const QString kWorktree = "75ec6b8a-e19a-475b-8052-4dd91bc5cf3f"; // /home/user/repo/.claude/worktrees/cand-wt

QDateTime at(int hour, int minute, int day = 5) {
    return QDateTime(QDate(2026, 12, day), QTime(hour, minute), QTimeZone::UTC);
}

QVariantMap row(const QVariantList &rows, const QString &id) {
    for (const QVariant &value : rows)
        if (value.toMap().value("id").toString() == id)
            return value.toMap();
    return {};
}

QStringList ids(const QVariantList &rows) {
    QStringList out;
    for (const QVariant &value : rows)
        out << value.toMap().value("id").toString();
    return out;
}

// A catalog on a fake folder, with the clock at 2026-12-05 18:00 UTC (15:00 in
// America/Sao_Paulo).
struct Catalog {
    QTemporaryDir tmp;
    FakeClaudeFolder folder{tmp.path()};
    Workspace workspace;
    std::unique_ptr<ClaudeSessions> sessions;

    void open() {
        sessions = std::make_unique<ClaudeSessions>(folder.data(), folder.proc(), &workspace);
        sessions->setClock([] { return at(18, 0); });
    }
    bool loaded() { return QTest::qWaitFor([this] { return sessions->loaded(); }, 5000); }
};

} // namespace

class ClaudeSessionsTests : public QObject {
    Q_OBJECT

private slots:
    void init() { QTest::failOnWarning(); }

    // ---- saved sessions ----

    void savedSessionsListTheirIdFolderNameBranchAndLastActivity() {
        Catalog c;
        const QString plainPath = c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 10));
        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(16, 20));
        c.folder.addTranscript("worktree_session", kWorktree, "/home/user/repo/.claude/worktrees/cand-wt", at(17, 30));
        c.open();
        QVERIFY(c.loaded());

        const QVariantList rows = c.sessions->recentRows();
        QCOMPARE(ids(rows), (QStringList{kWorktree, kNamed, kPlain})); // newest first
        QCOMPARE(c.sessions->openRows().size(), 0);

        const QVariantMap plain = row(rows, kPlain);
        QCOMPARE(plain.value("title").toString(), QString("Reply with exactly: pong")); // no title: the first message
        QCOMPARE(plain.value("cwd").toString(), QString("/home/user/project"));        // the current one, not the scratch detour
        QCOMPARE(plain.value("folderLabel").toString(), QString("project"));
        QCOMPARE(plain.value("branch").toString(), QString());                         // "HEAD" means no branch
        QCOMPARE(plain.value("lastActivityMs").toLongLong(), at(15, 10).toMSecsSinceEpoch());
        QCOMPARE(plain.value("open").toBool(), false);
        QCOMPARE(plain.value("status").toString(), QString());
        QCOMPARE(plain.value("transcriptPath").toString(), plainPath);
        QCOMPARE(plain.value("hasTranscript").toBool(), true);

        const QVariantMap named = row(rows, kNamed);
        QCOMPARE(named.value("title").toString(), QString("Candeia test name")); // the custom title wins
        const QVariantMap worktree = row(rows, kWorktree);
        QCOMPARE(worktree.value("branch").toString(), QString("worktree-cand-wt"));
        QCOMPARE(worktree.value("folderLabel").toString(), QString("cand-wt"));
        QCOMPARE(worktree.value("title").toString(),
                 QString("Run `pwd` with the Bash tool and reply with its output only."));
    }

    void recentSessionsAreGroupedByFolderNewestGroupFirst() {
        Catalog c;
        c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 10));
        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(16, 20));
        c.folder.addTranscript("worktree_session", kWorktree, "/home/user/repo/.claude/worktrees/cand-wt", at(17, 30));
        c.open();
        QVERIFY(c.loaded());

        const QVariantList groups = c.sessions->recentGroups();
        QCOMPARE(groups.size(), 2);
        QCOMPARE(groups[0].toMap().value("folder").toString(), QString("/home/user/repo/.claude/worktrees/cand-wt"));
        QCOMPARE(groups[0].toMap().value("folderLabel").toString(), QString("cand-wt"));
        QCOMPARE(ids(groups[1].toMap().value("rows").toList()), (QStringList{kNamed, kPlain}));
        QCOMPARE(c.sessions->recentCount(), 3);
    }

    void aSlashCommandIsTheNameOfASessionThatStartedWithOne() {
        Catalog c;
        c.folder.addTranscript("compact_and_local_commands", "c0ffee00-0000-4000-8000-000000000000", "/home/user/project",
                               at(16, 0));
        c.open();
        QVERIFY(c.loaded());
        QCOMPARE(c.sessions->recentRows().value(0).toMap().value("title").toString(), QString("/context"));
    }

    void aHugeTranscriptIsReadFromItsEndsOnly() {
        Catalog c;
        // 700 KB of noise lines before the first prompt, the title in the last
        // 64 KB, and a partial line first in that window.
        QByteArray bytes;
        const QByteArray noise = "{\"type\":\"attachment\",\"cwd\":\"/home/user/big\",\"gitBranch\":\"main\",\"timestamp\":\"2026-12-05T10:00:00.000Z\",\"attachment\":{\"type\":\"file\",\"content\":\""
                                 + QByteArray(2000, 'x') + "\"}}" + "\n";
        for (int i = 0; i < 350; ++i)
            bytes += noise;
        bytes += "{\"type\":\"user\",\"cwd\":\"/home/user/big\",\"gitBranch\":\"feature\",\"message\":{\"role\":\"user\",\"content\":\"First real prompt\"}}" "\n";
        for (int i = 0; i < 100; ++i)
            bytes += noise;
        bytes += "{\"type\":\"custom-title\",\"customTitle\":\"Old title\"}" "\n";
        bytes += "{\"type\":\"custom-title\",\"customTitle\":\"Final title\"}" "\n";
        bytes += "{\"type\":\"user\",\"cwd\":\"/home/user/big2\",\"gitBranch\":\"later\",\"message\":{\"role\":\"user\",\"content\":\"again\"}}" "\n";
        bytes += "{\"type\":\"last-prompt\",\"lastPrompt\":\"again\"}" "\n";
        c.folder.addTranscriptText("aaaaaaaa-0000-4000-8000-000000000001", "/home/user/big", bytes, at(12, 0));
        // Without a title the first message names it, even 700 KB down.
        QByteArray untitled = bytes;
        untitled.replace("Final title", "").replace("Old title", "");
        untitled.replace("{\"type\":\"custom-title\",\"customTitle\":\"\"}", "{\"type\":\"mode\"}");
        c.folder.addTranscriptText("aaaaaaaa-0000-4000-8000-000000000002", "/home/user/big", untitled, at(11, 0));
        c.open();
        QVERIFY(c.loaded());

        const QVariantMap titled = row(c.sessions->recentRows(), "aaaaaaaa-0000-4000-8000-000000000001");
        QCOMPARE(titled.value("title").toString(), QString("Final title"));
        QCOMPARE(titled.value("cwd").toString(), QString("/home/user/big2")); // the last one
        QCOMPARE(titled.value("branch").toString(), QString("later"));
        const QVariantMap plain = row(c.sessions->recentRows(), "aaaaaaaa-0000-4000-8000-000000000002");
        QCOMPARE(plain.value("title").toString(), QString("First real prompt"));
    }

    void linesAndFieldsItDoesNotUnderstandAreSkippedSilently() {
        Catalog c;
        QByteArray bytes;
        bytes += "not json at all\n";
        bytes += "{\"type\":\"brand-new-type\",\"payload\":{\"a\":[1,2,3]}}\n";
        bytes += "[1,2,3]\n";
        bytes += "{\"type\":\"user\",\"cwd\":\"/home/user/odd\",\"message\":{\"role\":\"user\",\"content\":42},\"newField\":true}\n";
        bytes += "{\"type\":\"user\",\"cwd\":\"/home/user/odd\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"Hello there\"},{\"type\":\"hologram\"}]}}\n";
        bytes += "{\"type\":\"custom-title\",\"customTitle\":12}\n";
        bytes += "{\"type\":\"last-prompt\",\"lastPrompt\":\"Hello there\"}\n";
        bytes += "{\"type\":\"assistant\",\"cwd\":\"/home/user/odd\",\"mess"; // cut mid-line, as a live append can be
        c.folder.addTranscriptText("bbbbbbbb-0000-4000-8000-000000000001", "/home/user/odd", bytes, at(9, 0));
        // An empty file and a file that is not JSON at all.
        c.folder.addTranscriptText("bbbbbbbb-0000-4000-8000-000000000002", "/home/user/odd", "", at(9, 1));
        c.folder.addTranscriptText("bbbbbbbb-0000-4000-8000-000000000003", "/home/user/odd", "garbage\ngarbage\n", at(9, 2));
        // Registry files: unknown fields, a broken one, and a key file nobody reads.
        c.folder.addRegistry("snapshot_before_initialize", 7001, {{"futureField", QVariantMap{{"a", 1}}}});
        c.folder.setLive(7001, c.folder.procStartOf(7001));
        QFile broken(c.folder.data() + "/sessions/7002.json");
        QVERIFY(broken.open(QIODevice::WriteOnly));
        broken.write("{\"pid\": 7002, \"sess");
        broken.close();
        QVERIFY(testsupport_writeKey(c.folder.data() + "/sessions/7001.0123456789abcdef.key"));
        c.open();
        QVERIFY(c.loaded());

        QVERIFY(ids(c.sessions->recentRows()).contains("bbbbbbbb-0000-4000-8000-000000000001"));
        QCOMPARE(row(c.sessions->recentRows(), "bbbbbbbb-0000-4000-8000-000000000001").value("title").toString(),
                 QString("Hello there"));
        QCOMPARE(c.sessions->openRows().size(), 1); // the broken entry is not one
    }

    void theFolderIsNeverWrittenTo() {
        Catalog c;
        c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        c.folder.addRegistry("4343", 4343);
        c.folder.setLive(4343, c.folder.procStartOf(4343));
        QVERIFY(testsupport_writeKey(c.folder.data() + "/sessions/4343.0123456789abcdef.key"));
        const auto snapshot = [&c] {
            QStringList out;
            QDirIterator it(c.tmp.path(), QDir::AllEntries | QDir::NoDotAndDotDot, QDirIterator::Subdirectories);
            while (it.hasNext()) {
                const QFileInfo info(it.next());
                out << info.filePath() + "|" + QString::number(info.size()) + "|"
                           + QString::number(info.lastModified().toMSecsSinceEpoch());
            }
            out.sort();
            return out;
        };
        const QStringList before = snapshot();
        c.open();
        QVERIFY(c.loaded());
        c.sessions->refresh();
        QCOMPARE(c.sessions->openCount(), 1);
        QCOMPARE(snapshot(), before);
    }

    // ---- open sessions ----

    void aRegisteredSessionWithALiveProcessIsOpenWithItsStateOriginAndName() {
        Catalog c;
        c.folder.addRegistry("4343", 4343);
        c.folder.setLive(4343, c.folder.procStartOf(4343));
        c.folder.addRegistry("4444", 4444);
        c.folder.setLive(4444, c.folder.procStartOf(4444));
        c.open();
        QVERIFY(c.loaded());

        const QVariantList open = c.sessions->openRows();
        QCOMPARE(open.size(), 2);
        const QVariantMap login = row(open, "22222222-3333-4444-8555-666666666666");
        QCOMPARE(login.value("title").toString(), QString("Fix the login bug"));
        QCOMPARE(login.value("open").toBool(), true);
        QCOMPARE(login.value("status").toString(), QString("waiting"));
        QCOMPARE(login.value("origin").toString(), QString("terminal"));
        QCOMPARE(login.value("pid").toInt(), 4343);
        QCOMPARE(login.value("cwd").toString(), QString("/home/user/project"));
        QCOMPARE(login.value("hasTranscript").toBool(), false); // nothing written yet
        QCOMPARE(login.value("transcriptPath").toString(),
                 c.folder.data() + "/projects/-home-user-project/22222222-3333-4444-8555-666666666666.jsonl");
        const QVariantMap app = row(open, "33333333-4444-4555-8666-777777777777");
        QCOMPARE(app.value("origin").toString(), QString("claudeApp"));
        QCOMPARE(app.value("status").toString(), QString("idle"));
        QCOMPARE(app.value("folderLabel").toString(), QString("feature-x"));
        QCOMPARE(c.sessions->recentRows().size(), 0); // an open session is not also a recent one
    }

    void aRegisteredSessionWhoseProcessIsGoneCountsAsSaved() {
        Catalog c;
        // Dead: no /proc entry. Reused pid: another start time. Zombie: exited, not collected.
        c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        c.folder.addRegistry("4242", 4242, {{"sessionId", kPlain}});
        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(15, 1));
        c.folder.addRegistry("4343", 4343, {{"sessionId", kNamed}});
        c.folder.setLive(4343, "999999");
        c.folder.addTranscript("worktree_session", kWorktree, "/home/user/repo/.claude/worktrees/cand-wt", at(15, 2));
        c.folder.addRegistry("4444", 4444, {{"sessionId", kWorktree}});
        c.folder.setLive(4444, c.folder.procStartOf(4444), "Z");
        // Died with nothing saved: not listed at all.
        c.folder.addRegistry("snapshot_before_initialize", 4545);
        c.open();
        QVERIFY(c.loaded());

        QCOMPARE(c.sessions->openRows().size(), 0);
        QCOMPARE(c.sessions->workingCount(), 0);
        QCOMPARE(ids(c.sessions->recentRows()).size(), 3);
        QCOMPARE(row(c.sessions->recentRows(), kPlain).value("open").toBool(), false);
        QCOMPARE(row(c.sessions->recentRows(), kPlain).value("status").toString(), QString());
    }

    void aDerivedPlaceholderNameGivesWayToTheSavedTitleAndOwnProcessesAreCandeia() {
        Catalog c;
        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(17, 0));
        c.folder.addRegistry("4242", 4242, {{"sessionId", kNamed}}); // sdk-cli, name "project-65" derived
        c.folder.setLive(4242, c.folder.procStartOf(4242));
        c.folder.addRegistry("4444", 4444, {{"entrypoint", "candeia"}});
        c.folder.setLive(4444, c.folder.procStartOf(4444));
        c.open();
        QVERIFY(c.loaded());

        QCOMPARE(row(c.sessions->openRows(), kNamed).value("title").toString(), QString("Candeia test name"));
        QCOMPARE(row(c.sessions->openRows(), kNamed).value("origin").toString(), QString("sdk"));
        QCOMPARE(row(c.sessions->openRows(), "33333333-4444-4555-8666-777777777777").value("origin").toString(),
                 QString("candeia"));
        QSignalSpy spy(c.sessions.get(), &ClaudeSessions::rowsChanged);
        c.sessions->addOwnedPid(4242);
        QCOMPARE(row(c.sessions->openRows(), kNamed).value("origin").toString(), QString("candeia"));
        QVERIFY(spy.count() >= 1);
    }

    void twoProcessesOnOneSessionAreOneRowAndOnlyBusyOnesAreWorking() {
        Catalog c;
        c.folder.addRegistry("4242", 4242, {{"status", "busy"}, {"updatedAt", 1000}});
        c.folder.setLive(4242, c.folder.procStartOf(4242));
        c.folder.addRegistry("4242", 4243, {{"status", "idle"}, {"updatedAt", 2000}, {"procStart", "7"}});
        c.folder.setLive(4243, "7");
        c.folder.addRegistry("4343", 4343, {{"status", "waiting"}});
        c.folder.setLive(4343, c.folder.procStartOf(4343));
        c.open();
        QVERIFY(c.loaded());

        QCOMPARE(c.sessions->openCount(), 2);
        QCOMPARE(c.sessions->workingCount(), 0); // the newer entry of the shared session is idle; waiting is not working
        // The one that waits for you is listed apart, for the execution drawer to put above the working ones.
        QCOMPARE(c.sessions->waitingCount(), 1);
        QCOMPARE(c.sessions->waitingRows().value(0).toMap().value("status").toString(), QString("waiting"));
        c.folder.replaceRegistry("4242", 4243, {{"status", "busy"}, {"updatedAt", 3000}});
        QTRY_COMPARE(c.sessions->workingCount(), 1);
        const QVariantMap working = c.sessions->workingRows().value(0).toMap();
        QCOMPARE(working.value("id").toString(), QString("11111111-2222-4333-8444-555555555555"));
        QCOMPARE(working.value("status").toString(), QString("busy"));
    }

    // ---- live changes, by file watching ----

    void aSessionOpeningChangingStateAndClosingReachTheListWithoutAnyTimer() {
        Catalog c;
        c.open();
        QVERIFY(c.loaded());
        QCOMPARE(c.sessions->openCount(), 0);
        QSignalSpy spy(c.sessions.get(), &ClaudeSessions::rowsChanged);

        c.folder.addRegistry("4343", 4343, {{"status", "idle"}});
        c.folder.setLive(4343, c.folder.procStartOf(4343));
        QTRY_COMPARE(c.sessions->openCount(), 1);
        QCOMPARE(c.sessions->openRows().value(0).toMap().value("status").toString(), QString("idle"));

        // In place, like a process updating its file...
        c.folder.addRegistry("4343", 4343, {{"status", "busy"}});
        QTRY_COMPARE(c.sessions->openRows().value(0).toMap().value("status").toString(), QString("busy"));
        QCOMPARE(c.sessions->workingCount(), 1);
        // ...and replaced by a rename, which drops a watch on the old file.
        c.folder.replaceRegistry("4343", 4343, {{"status", "waiting"}});
        QTRY_COMPARE(c.sessions->openRows().value(0).toMap().value("status").toString(), QString("waiting"));
        c.folder.replaceRegistry("4343", 4343, {{"status", "idle"}});
        QTRY_COMPARE(c.sessions->openRows().value(0).toMap().value("status").toString(), QString("idle"));
        QCOMPARE(c.sessions->workingCount(), 0);

        // A clean exit deletes the file.
        c.folder.removeRegistry(4343);
        QTRY_COMPARE(c.sessions->openCount(), 0);
        QVERIFY(spy.count() >= 4);
    }

    void newHistoryReachesTheListWhileASessionIsOpen() {
        Catalog c;
        const QDateTime old(QDate(2026, 1, 1), QTime(9, 0), QTimeZone::UTC);
        const QString path = c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", old);
        c.folder.addRegistry("4242", 4242, {{"sessionId", kPlain}, {"updatedAt", 1000}});
        c.folder.setLive(4242, c.folder.procStartOf(4242));
        c.open();
        QVERIFY(c.loaded());
        QCOMPARE(row(c.sessions->openRows(), kPlain).value("title").toString(), QString("Reply with exactly: pong"));

        QVERIFY(FakeClaudeFolder::append(path, "{\"type\":\"custom-title\",\"customTitle\":\"Renamed in the terminal\"}\n"
                                               "{\"type\":\"user\",\"cwd\":\"/home/user/project\",\"gitBranch\":\"fix/login\",\"message\":{\"role\":\"user\",\"content\":\"next\"}}\n"));
        QTRY_COMPARE(row(c.sessions->openRows(), kPlain).value("title").toString(), QString("Renamed in the terminal"));
        QCOMPARE(row(c.sessions->openRows(), kPlain).value("branch").toString(), QString("fix/login"));
        QVERIFY(row(c.sessions->openRows(), kPlain).value("lastActivityMs").toLongLong() > old.toMSecsSinceEpoch());
    }

    void aNewTranscriptInAKnownOrNewFolderAppears() {
        Catalog c;
        c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        c.open();
        QVERIFY(c.loaded());
        QCOMPARE(c.sessions->recentCount(), 1);

        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(16, 0)); // same folder
        QTRY_COMPARE(c.sessions->recentCount(), 2);
        c.folder.addTranscript("worktree_session", kWorktree, "/home/user/other", at(17, 0)); // a folder never seen
        QTRY_COMPARE(c.sessions->recentCount(), 3);
        QCOMPARE(c.sessions->recentRows().value(0).toMap().value("id").toString(), kWorktree);
    }

    void aTranscriptThatIsDeletedLeavesTheList() {
        Catalog c;
        const QString plain = c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(16, 0));
        c.folder.addTranscript("worktree_session", kWorktree, "/home/user/other", at(17, 0));
        c.open();
        QVERIFY(c.loaded());
        QCOMPARE(c.sessions->recentCount(), 3);
        QVERIFY(QFile::remove(plain)); // a file of a folder that stays
        QTRY_COMPARE(c.sessions->recentCount(), 2);
        QVERIFY(QDir(c.folder.data() + "/projects/" + FakeClaudeFolder::slug("/home/user/other")).removeRecursively());
        QTRY_COMPARE(c.sessions->recentCount(), 1); // and a whole folder
        QCOMPARE(c.sessions->recentRows().value(0).toMap().value("id").toString(), kNamed);
    }

    void aProcessThatDiesWithoutCleaningUpLeavesTheOpenList() {
        // The only case a file cannot announce: a SIGKILL leaves the file behind.
        // Uses the real /proc and a real child process.
        QTemporaryDir tmp;
        FakeClaudeFolder folder(tmp.path());
        QProcess child;
        child.start("sleep", {"60"});
        QVERIFY(child.waitForStarted());
        const qint64 pid = child.processId();
        QFile stat(QString("/proc/%1/stat").arg(pid));
        QVERIFY(stat.open(QIODevice::ReadOnly));
        const QByteArray line = stat.readAll();
        const QString start = QString::fromLatin1(line.mid(line.lastIndexOf(')') + 2).split(' ').value(19));
        folder.addRegistry("4343", pid, {{"procStart", start}});

        ClaudeSessions sessions(folder.data(), "/proc");
        QVERIFY(QTest::qWaitFor([&] { return sessions.loaded(); }, 5000));
        QCOMPARE(sessions.openCount(), 1);
        child.kill();
        QTRY_COMPARE_WITH_TIMEOUT(sessions.openCount(), 0, 5000);
        child.waitForFinished();
    }

    // ---- what later tickets read ----

    void recentFoldersAreTheDistinctFoldersOfAllSessionsNewestFirst() {
        Catalog c;
        c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(16, 0));
        c.folder.addTranscript("worktree_session", kWorktree, "/home/user/repo/.claude/worktrees/cand-wt", at(15, 30));
        c.folder.addRegistry("4343", 4343); // open, in /home/user/project, newest of all (no transcript, updatedAt in 2026)
        c.folder.setLive(4343, c.folder.procStartOf(4343));
        c.open();
        QVERIFY(c.loaded());
        QCOMPARE(c.sessions->recentFolders(),
                 (QStringList{"/home/user/project", "/home/user/repo/.claude/worktrees/cand-wt"}));
    }

    void aSessionIsLookedUpByIdWithItsTranscriptPath() {
        Catalog c;
        const QString path = c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        c.open();
        QVERIFY(c.loaded());
        QCOMPARE(c.sessions->session(kPlain).value("transcriptPath").toString(), path);
        QCOMPARE(c.sessions->transcriptPath(kPlain), path);
        QCOMPARE(c.sessions->session("nope").isEmpty(), true);
        QCOMPARE(c.sessions->transcriptPath("nope"), QString());
    }

    // ---- the list the left bar shows ----

    void theSearchFiltersByNameFolderAndBranch() {
        Catalog c;
        c.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        c.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(16, 0));
        c.folder.addTranscript("worktree_session", kWorktree, "/home/user/repo/.claude/worktrees/cand-wt", at(17, 0));
        c.open();
        QVERIFY(c.loaded());

        c.workspace.setSidebarSearch("PONG"); // a name, any case
        QCOMPARE(ids(c.sessions->recentRows()), (QStringList{kPlain}));
        QVERIFY(c.sessions->searching());
        c.workspace.setSidebarSearch("cand-wt"); // a folder (and a branch)
        QCOMPARE(ids(c.sessions->recentRows()), (QStringList{kWorktree}));
        c.workspace.setSidebarSearch("worktree-cand"); // a branch only
        QCOMPARE(ids(c.sessions->recentRows()), (QStringList{kWorktree}));
        c.workspace.setSidebarSearch("zzz");
        QCOMPARE(c.sessions->recentRows().size(), 0);
        QVERIFY(c.sessions->noMatches());
        c.workspace.setSidebarSearch({});
        QCOMPARE(c.sessions->recentRows().size(), 3);
        QVERIFY(!c.sessions->noMatches());
    }

    void theTimeOfTheLastActivityIsTheHourToday() {
        const QDateTime now = at(18, 0); // 15:00 in Sao Paulo
        QCOMPARE(ClaudeSessions::timeLabel(at(17, 30).toMSecsSinceEpoch(), now), QString("14:30"));
        QCOMPARE(ClaudeSessions::timeLabel(at(2, 0).toMSecsSinceEpoch(), now), QString("04/12")); // 23:00 on the 4th: another day
        QCOMPARE(ClaudeSessions::timeLabel(at(2, 0, 3).toMSecsSinceEpoch(), now), QString("02/12")); // other day: dd/MM
        QCOMPARE(ClaudeSessions::timeLabel(0, now), QString());
    }

    void theDefaultFolderIsClaudeConfigDirOrDotClaude() {
        qputenv("CLAUDE_CONFIG_DIR", "/somewhere/else");
        QCOMPARE(ClaudeSessions::defaultDataDir(), QString("/somewhere/else"));
        qunsetenv("CLAUDE_CONFIG_DIR");
        QVERIFY(ClaudeSessions::defaultDataDir().endsWith("/.claude"));
    }

private:
    static bool testsupport_writeKey(const QString &path) {
        QFile file(path);
        return file.open(QIODevice::WriteOnly) && file.write("{not valid json, and never read}") > 0;
    }
};

QTEST_MAIN(ClaudeSessionsTests)
#include "claudesessions_tests.moc"

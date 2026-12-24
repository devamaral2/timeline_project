#include <QDirIterator>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTimeZone>
#include <QtTest>

#include "claudefake.h"
#include "claudestore.h"
#include "workspace.h"

using testsupport::FakeClaudeFolder;

namespace {

const QString kPlain = "982c6625-8a7f-47dd-8aa3-3dcaad5ad435";    // two turns, cwd /home/user/project, branch HEAD
const QString kNamed = "14beab29-d5ca-4528-a459-bea882b5d1a5";    // custom title "Candeia test name"
const QString kWorktree = "75ec6b8a-e19a-475b-8052-4dd91bc5cf3f"; // /home/user/repo/.claude/worktrees/cand-wt
const QString kWorktreeCwd = "/home/user/repo/.claude/worktrees/cand-wt";

QDateTime at(int hour, int minute, int day = 5) {
    return QDateTime(QDate(2026, 12, day), QTime(hour, minute), QTimeZone::utc());
}

struct Store {
    QTemporaryDir tmp;
    FakeClaudeFolder folder{tmp.path()};
    Workspace workspace;
    ClaudeStore store{folder.data(), folder.proc(), &workspace};
};

bool writeKey(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write("{not valid json, and never read}") > 0;
}

} // namespace

// What the app reads of Claude Code's own folder (ticket 289): one session at a time, by its id (a
// local chat resuming, or open somewhere else), and the recent folders for the folder picker. Nothing
// here lists the sessions of the computer.
class ClaudeStoreTests : public QObject {
    Q_OBJECT

private slots:
    void init() { QTest::failOnWarning(QRegularExpression(".*")); }

    void aSavedSessionIsFoundByItsIdInWhateverFolderHoldsIt() {
        Store s;
        s.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        // A worktree session lives under the worktree's own folder, not the project's.
        const QString path = s.folder.addTranscript("worktree_session", kWorktree, kWorktreeCwd, at(16, 0));
        const QVariantMap row = s.store.session(kWorktree);
        QCOMPARE(row.value("transcriptPath").toString(), path);
        QCOMPARE(row.value("hasTranscript").toBool(), true);
        QCOMPARE(row.value("cwd").toString(), kWorktreeCwd);
        QCOMPARE(row.value("folderLabel").toString(), QString("cand-wt"));
        QCOMPARE(row.value("branch").toString(), QString("worktree-cand-wt"));
        QCOMPARE(row.value("open").toBool(), false);
        QCOMPARE(row.value("status").toString(), QString());
        QCOMPARE(row.value("pid").toLongLong(), qint64(0));
        QCOMPARE(s.store.session(kPlain).value("branch").toString(), QString()); // "HEAD" means no branch
        QVERIFY(s.store.session("00000000-0000-4000-8000-00000000dead").isEmpty());
        QVERIFY(s.store.session("../escape").isEmpty()); // an id is a file name, never a path
        QVERIFY(s.store.session(QString()).isEmpty());
    }

    void aSessionAnotherProcessHoldsIsOpenWithItsStateAndOrigin() {
        Store s;
        s.folder.addRegistry("4343", 4343);
        s.folder.setLive(4343, s.folder.procStartOf(4343));
        const QVariantMap row = s.store.session("22222222-3333-4444-8555-666666666666");
        QCOMPARE(row.value("open").toBool(), true);
        QCOMPARE(row.value("status").toString(), QString("waiting"));
        QCOMPARE(row.value("origin").toString(), QString("terminal"));
        QCOMPARE(row.value("pid").toInt(), 4343);
        QCOMPARE(row.value("cwd").toString(), QString("/home/user/project"));
        QCOMPARE(row.value("hasTranscript").toBool(), false); // nothing written yet: where it will be
        QCOMPARE(row.value("transcriptPath").toString(),
                 s.folder.data() + "/projects/-home-user-project/22222222-3333-4444-8555-666666666666.jsonl");
    }

    void aRegistrationWhoseProcessIsGoneIsNotOpen() {
        Store s;
        s.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        s.folder.addRegistry("4242", 4242, {{"sessionId", kPlain}}); // no /proc entry
        s.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(15, 1));
        s.folder.addRegistry("4343", 4343, {{"sessionId", kNamed}});
        s.folder.setLive(4343, "999999"); // the pid was reused
        s.folder.addTranscript("worktree_session", kWorktree, kWorktreeCwd, at(15, 2));
        s.folder.addRegistry("4444", 4444, {{"sessionId", kWorktree}});
        s.folder.setLive(4444, s.folder.procStartOf(4444), "Z"); // exited, not collected
        for (const QString &id : {kPlain, kNamed, kWorktree})
            QCOMPARE(s.store.session(id).value("open").toBool(), false);
        // Died with nothing saved: there is no such session.
        s.folder.addRegistry("snapshot_before_initialize", 4545);
        s.store.refresh();
        QVERIFY(s.store.session("11111111-2222-4333-8444-555555555555").isEmpty());
    }

    void aSessionAskedAboutIsFollowedAsItOpensChangesAndCloses() {
        Store s;
        s.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        QCOMPARE(s.store.session(kPlain).value("open").toBool(), false);
        QSignalSpy spy(&s.store, &ClaudeStore::changed);

        s.folder.addRegistry("4343", 4343, {{"sessionId", kPlain}, {"status", "idle"}});
        s.folder.setLive(4343, s.folder.procStartOf(4343));
        QTRY_COMPARE(s.store.session(kPlain).value("status").toString(), QString("idle"));
        // In place, like a process updating its file...
        s.folder.addRegistry("4343", 4343, {{"sessionId", kPlain}, {"status", "busy"}});
        QTRY_COMPARE(s.store.session(kPlain).value("status").toString(), QString("busy"));
        // ...and replaced by a rename, which drops a watch on the old file.
        s.folder.replaceRegistry("4343", 4343, {{"status", "waiting"}});
        QTRY_COMPARE(s.store.session(kPlain).value("status").toString(), QString("waiting"));
        s.folder.removeRegistry(4343);
        QTRY_COMPARE(s.store.session(kPlain).value("open").toBool(), false);
        QVERIFY(spy.count() >= 4);
    }

    void comingBackToTheWindowSeesAProcessThatDiedWithoutCleaningUp() {
        Store s;
        s.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        s.folder.addRegistry("4343", 4343, {{"sessionId", kPlain}});
        s.folder.setLive(4343, s.folder.procStartOf(4343));
        s.workspace.setWindowActive(false);
        QCOMPARE(s.store.session(kPlain).value("open").toBool(), true);
        s.folder.kill(4343);
        s.workspace.setWindowActive(true);
        QTRY_COMPARE(s.store.session(kPlain).value("open").toBool(), false);
    }

    void theRecentFoldersAreWhereClaudeCodeWorkedNewestFirst() {
        Store s;
        s.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        s.folder.addTranscript("worktree_session", kWorktree, kWorktreeCwd, at(15, 30));
        s.folder.addTranscript("named_session_custom_title", kNamed, "/home/user/project", at(16, 0));
        QCOMPARE(s.store.recentFolders(), (QStringList{"/home/user/project", kWorktreeCwd}));
        QCOMPARE(s.store.recentFolders(1), (QStringList{"/home/user/project"}));
    }

    void theFolderIsNeverWrittenToAndItsKeyFilesAreNeverRead() {
        Store s;
        s.folder.addTranscript("plain_two_turns", kPlain, "/home/user/project", at(15, 0));
        s.folder.addRegistry("4343", 4343);
        s.folder.setLive(4343, s.folder.procStartOf(4343));
        QVERIFY(writeKey(s.folder.data() + "/sessions/4343.0123456789abcdef.key"));
        QFile broken(s.folder.data() + "/sessions/7002.json");
        QVERIFY(broken.open(QIODevice::WriteOnly));
        broken.write("{\"pid\": 7002, \"sess"); // half written
        broken.close();
        const auto snapshot = [&s] {
            QStringList out;
            QDirIterator it(s.tmp.path(), QDir::AllEntries | QDir::NoDotAndDotDot, QDirIterator::Subdirectories);
            while (it.hasNext()) {
                const QFileInfo info(it.next());
                out << info.filePath() + "|" + QString::number(info.size()) + "|"
                           + QString::number(info.lastModified().toMSecsSinceEpoch());
            }
            out.sort();
            return out;
        };
        const QStringList before = snapshot();
        QCOMPARE(s.store.session("22222222-3333-4444-8555-666666666666").value("open").toBool(), true);
        s.store.session(kPlain);
        s.store.recentFolders();
        s.store.refresh();
        QCOMPARE(snapshot(), before);
    }

    void theDefaultFolderIsClaudeConfigDirOrDotClaude() {
        qputenv("CLAUDE_CONFIG_DIR", "/somewhere/else");
        QCOMPARE(ClaudeStore::defaultDataDir(), QString("/somewhere/else"));
        qunsetenv("CLAUDE_CONFIG_DIR");
        QVERIFY(ClaudeStore::defaultDataDir().endsWith("/.claude"));
    }
};

QTEST_MAIN(ClaudeStoreTests)
#include "claudestore_tests.moc"

#include <QDir>
#include <QFile>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "claudeconversation.h"
#include "claudefake.h"
#include "claudefollower.h"

using testsupport::FakeClaudeFolder;

namespace {

QByteArray fixture(const QString &name) {
    return FakeClaudeFolder::fixture("transcripts/" + name + ".jsonl");
}

QByteArray userLine(const QString &uuid, const QString &text) {
    return QJsonDocument(QJsonObject{{"type", "user"}, {"uuid", uuid}, {"message", QJsonObject{{"role", "user"}, {"content", text}}}})
               .toJson(QJsonDocument::Compact)
           + "\n";
}

// A harness line like Claude Code's api-request blobs: one huge JSON line.
QByteArray blobLine(int size) {
    return "{\"type\":\"api-request-blob\",\"payload\":\"" + QByteArray(size, 'x') + "\"}\n";
}

} // namespace

// The follower keeps a ClaudeConversation in step with a transcript that
// another process is still writing: it reads what is there, then only what is
// appended, and never half a line.
class ClaudeFollowerTests : public QObject {
    Q_OBJECT

    QTemporaryDir dir;
    QString path() const { return dir.filePath("projects/-home-user-project/5e55a10e.jsonl"); }

private slots:
    void init() {
        QDir(dir.path()).removeRecursively();
        QDir().mkpath(dir.path());
        QDir().mkpath(QFileInfo(path()).absolutePath());
    }

    void itReadsTheWholeFileOnStart() {
        QVERIFY(testsupport_write(path(), fixture("tool_trace_session")));
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        QTRY_VERIFY(follower.loaded());
        QCOMPARE(conversation.turnCount(), 2);
        QCOMPARE(conversation.turns().first().text, QString("Fix the failing test in the parser"));
    }

    void linesAppendedLaterShowUpWithoutReloading() {
        QVERIFY(testsupport_write(path(), userLine("u1", "first")));
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        QTRY_COMPARE(conversation.turnCount(), 1);
        QSignalSpy changed(&conversation, &ClaudeConversation::changed);
        QVERIFY(FakeClaudeFolder::append(path(), userLine("u2", "second")));
        QTRY_COMPARE(conversation.turnCount(), 2);
        QVERIFY(changed.count() >= 1);
        QCOMPARE(conversation.turns().last().text, QString("second"));
        // The turns already there were not read twice.
        QCOMPARE(conversation.turns().first().text, QString("first"));
    }

    void aHalfWrittenLineWaitsForItsNewline() {
        QVERIFY(testsupport_write(path(), userLine("u1", "first")));
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        QTRY_COMPARE(conversation.turnCount(), 1);
        const QByteArray whole = userLine("u2", "second");
        QVERIFY(FakeClaudeFolder::append(path(), whole.left(25)));
        QTest::qWait(300);
        QCOMPARE(conversation.turnCount(), 1);
        QVERIFY(FakeClaudeFolder::append(path(), whole.mid(25)));
        QTRY_COMPARE(conversation.turnCount(), 2);
    }

    void aFileThatDoesNotExistYetIsFollowedOnceItAppears() {
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        QTRY_VERIFY(follower.loaded());
        QCOMPARE(conversation.turnCount(), 0);
        QVERIFY(testsupport_write(path(), userLine("u1", "hello")));
        QTRY_COMPARE(conversation.turnCount(), 1);
    }

    void aFolderThatDoesNotExistYetIsFollowedToo() {
        const QString deep = dir.filePath("projects/-new-folder/abc.jsonl");
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(deep, &conversation);
        QTRY_VERIFY(follower.loaded());
        QDir().mkpath(QFileInfo(deep).absolutePath());
        QVERIFY(testsupport_write(deep, userLine("u1", "hello")));
        QTRY_COMPARE(conversation.turnCount(), 1);
    }

    void aFileRewrittenShorterIsReadAgainFromTheStart() {
        QVERIFY(testsupport_write(path(), userLine("u1", "first") + userLine("u2", "second") + userLine("u3", "third")));
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        QTRY_COMPARE(conversation.turnCount(), 3);
        QVERIFY(testsupport_write(path(), userLine("n1", "only")));
        QTRY_COMPARE(conversation.turnCount(), 1);
        QCOMPARE(conversation.turns().first().text, QString("only"));
    }

    void harnessBlobsAndUnknownLinesAreSkippedWithoutAWord() {
        const QByteArray blob = blobLine(3 * 1024 * 1024);
        const QByteArray junk = "not json at all\n{\"type\":\"future-thing\",\"x\":1}\n";
        QVERIFY(testsupport_write(path(), blob + junk + userLine("u1", "after the noise")));
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        QTRY_COMPARE(conversation.turnCount(), 1);
        QCOMPARE(conversation.turns().first().text, QString("after the noise"));
    }

    void aBigFileIsReadInSlicesSoTheWindowKeepsRunning() {
        QByteArray big;
        for (int i = 0; i < 9; ++i)
            big += blobLine(1024 * 1024);
        big += userLine("u1", "at the end");
        QVERIFY(testsupport_write(path(), big));
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        // It does not finish inside the constructor: the loop gets a turn between slices.
        QVERIFY(!follower.loaded());
        QTRY_VERIFY_WITH_TIMEOUT(follower.loaded(), 5000);
        QCOMPARE(conversation.turns().first().text, QString("at the end"));
    }

    void subagentFilesGiveTheStateOfABackgroundSubagent() {
        QVERIFY(testsupport_write(path(), fixture("tool_trace_session")));
        ClaudeConversation conversation;
        ClaudeTranscriptFollower follower(path(), &conversation);
        QTRY_VERIFY(follower.loaded());
        auto state = [&] {
            const Turn turn = conversation.turns().first();
            for (const TraceEntry &entry : turn.traceEntries)
                if (entry.id == "toolu_bg")
                    return entry.status;
            return QString();
        };
        QCOMPARE(state(), QString("pending")); // launched, no file says anything yet
        FakeClaudeFolder::addSubagentMeta(path(), "bbbb0271cccc0271d",
                                          {{"toolUseId", "toolu_bg"}, {"requestShape", "background"}, {"finished", false}});
        QTRY_COMPARE(state(), QString("running"));
        FakeClaudeFolder::addSubagentMeta(path(), "bbbb0271cccc0271d",
                                          {{"toolUseId", "toolu_bg"}, {"requestShape", "background"}, {"finished", true}});
        QTRY_COMPARE(state(), QString("done"));
    }

    void followingStopsWhenTheFollowerIsGone() {
        QVERIFY(testsupport_write(path(), userLine("u1", "first")));
        ClaudeConversation conversation;
        {
            ClaudeTranscriptFollower follower(path(), &conversation);
            QTRY_COMPARE(conversation.turnCount(), 1);
        }
        QVERIFY(FakeClaudeFolder::append(path(), userLine("u2", "second")));
        QTest::qWait(300);
        QCOMPARE(conversation.turnCount(), 1);
    }

private:
    static bool testsupport_write(const QString &file, const QByteArray &contents) {
        QDir().mkpath(QFileInfo(file).absolutePath());
        QFile out(file);
        if (!out.open(QIODevice::WriteOnly | QIODevice::Truncate))
            return false;
        return out.write(contents) == contents.size();
    }
};

QTEST_GUILESS_MAIN(ClaudeFollowerTests)
#include "claudefollower_tests.moc"

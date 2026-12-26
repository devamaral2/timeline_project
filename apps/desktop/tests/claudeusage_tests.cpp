#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QtTest>

#include "claudeconversation.h"
#include "claudefake.h"

using testsupport::FakeClaudeFolder;

namespace {

QList<QJsonObject> linesOf(const QByteArray &text) {
    QList<QJsonObject> lines;
    for (const QByteArray &line : text.split('\n'))
        if (!line.trimmed().isEmpty())
            lines << QJsonDocument::fromJson(line).object();
    return lines;
}

// A live stream: the `result` lines go to applyResult (the way the live client
// of ticket 272 will), every other line to applyLine.
void feedLive(ClaudeConversation &conversation, const QByteArray &stdoutText, int results = 1000) {
    int seen = 0;
    for (const QJsonObject &line : linesOf(stdoutText)) {
        if (line.value("type").toString() == "result") {
            if (seen++ >= results)
                break;
            conversation.applyResult(line);
            conversation.endTurn(line.value("is_error").toBool());
        } else {
            conversation.applyLine(line);
        }
    }
    conversation.commit();
}

QByteArray transcript(const QString &name) {
    return FakeClaudeFolder::fixture("transcripts/" + name + ".jsonl");
}

QByteArray stream(const QString &name) {
    return FakeClaudeFolder::fixture("stream/" + name + ".stdout.jsonl");
}

QJsonObject assistantLine(const QString &model, int input, int cacheRead, int cacheCreation, int output, bool sidechain = false) {
    QJsonObject usage{{"input_tokens", input},
                      {"cache_read_input_tokens", cacheRead},
                      {"cache_creation_input_tokens", cacheCreation},
                      {"output_tokens", output}};
    QJsonObject message{{"model", model},
                        {"role", "assistant"},
                        {"content", QJsonArray{QJsonObject{{"type", "text"}, {"text", "ok"}}}},
                        {"usage", usage}};
    return {{"type", "assistant"}, {"isSidechain", sidechain}, {"uuid", "u-1"}, {"message", message}};
}

} // namespace

// What the usage of a Claude Code Session says: the size of the last request
// (the context in use), the window, and what the last turn and the session cost,
// from the transcript on disk or from the live stream, never an estimate of ours.
class ClaudeUsageTests : public QObject {
    Q_OBJECT

private slots:
    void nothingIsKnownBeforeAnAnswerReportsUsage() {
        ClaudeConversation conversation;
        QVERIFY(!conversation.usage().known);
        QCOMPARE(conversation.usage().turnCostUsd, -1.0);
        QCOMPARE(conversation.usage().totalCostUsd, -1.0);
    }

    void theContextIsTheLastRequestOfTheTranscript() {
        ClaudeConversation conversation;
        for (const QJsonObject &line : linesOf(transcript("plain_two_turns")))
            conversation.applyLine(line);
        const ClaudeConversation::Usage usage = conversation.usage();
        QVERIFY(usage.known);
        QCOMPARE(usage.model, QString("claude-haiku-5-5"));
        QCOMPARE(usage.input, qint64(2));
        QCOMPARE(usage.cacheRead, qint64(18552));
        QCOMPARE(usage.cacheCreation, qint64(25200));
        QCOMPARE(usage.output, qint64(92));
        // What the request carried in: output tokens are not in the window yet.
        QCOMPARE(usage.used(), qint64(2 + 18552 + 25200));
    }

    void theCostStateOfTheTranscriptIsTheCostOfTheSession() {
        ClaudeConversation conversation;
        for (const QJsonObject &line : linesOf(transcript("plain_two_turns")))
            conversation.applyLine(line);
        // The last `cost-state` wins; the transcript says nothing per turn.
        QCOMPARE(conversation.usage().totalCostUsd, 0.009896);
        QCOMPARE(conversation.usage().turnCostUsd, -1.0);
    }

    void aLocalCommandsSyntheticAnswerDoesNotReplaceTheUsage() {
        ClaudeConversation conversation;
        conversation.applyLine(assistantLine("claude-haiku-5-5", 3, 100, 200, 7));
        conversation.applyLine(assistantLine("<synthetic>", 0, 0, 0, 0));
        QCOMPARE(conversation.usage().used(), qint64(303));
    }

    void aSubagentsOwnRequestsAreNotTheContext() {
        ClaudeConversation conversation;
        conversation.applyLine(assistantLine("claude-haiku-5-5", 3, 100, 200, 7));
        conversation.applyLine(assistantLine("claude-haiku-5-5", 9, 90000, 5, 1, true));
        QCOMPARE(conversation.usage().used(), qint64(303));
    }

    void aLiveResultGivesTheTurnCostAsTheStepOfTheTotal() {
        ClaudeConversation conversation;
        feedLive(conversation, stream("a_plain_text"), 1);
        QCOMPARE(conversation.usage().turnCostUsd, 0.00371046);
        QCOMPARE(conversation.usage().totalCostUsd, 0.00371046);

        ClaudeConversation both;
        feedLive(both, stream("a_plain_text"));
        // total_cost_usd is cumulative for the process: the second turn cost the difference.
        QCOMPARE(both.usage().totalCostUsd, 0.008982180000000001);
        QVERIFY(qAbs(both.usage().turnCostUsd - (0.008982180000000001 - 0.00371046)) < 1e-9);
    }

    void aLiveResultGivesTheRealWindowOfTheModel() {
        ClaudeConversation conversation;
        feedLive(conversation, stream("a_plain_text"));
        QCOMPARE(conversation.usage().contextWindow, qint64(1000000));
        QCOMPARE(conversation.usage().model, QString("claude-haiku-5-5"));
        QCOMPARE(conversation.usage().used(), qint64(2 + 18552 + 25200));
    }

    void aLocalCommandLeavesTheTurnCostAlone() {
        ClaudeConversation conversation;
        feedLive(conversation, stream("a_plain_text"));
        const double before = conversation.usage().turnCostUsd;
        conversation.applyResult(QJsonObject{{"type", "result"}, {"num_turns", 0}, {"total_cost_usd", 0.008982180000000001}});
        QCOMPARE(conversation.usage().turnCostUsd, before);
    }

    void aNewProcessStartsItsCostFromZero() {
        ClaudeConversation conversation;
        feedLive(conversation, stream("a_plain_text"));
        conversation.newProcess();
        conversation.applyResult(QJsonObject{{"type", "result"}, {"num_turns", 1}, {"total_cost_usd", 0.002}});
        QCOMPARE(conversation.usage().turnCostUsd, 0.002);
        QCOMPARE(conversation.usage().totalCostUsd, 0.002);
    }

    void theWindowCanBeToldByTheLiveClient() {
        ClaudeConversation conversation;
        conversation.applyLine(assistantLine("claude-opus-5-5", 1, 1000, 0, 1));
        QCOMPARE(conversation.usage().contextWindow, qint64(0));
        conversation.setContextWindow(400000);
        QCOMPARE(conversation.usage().contextWindow, qint64(400000));
    }

    void aResultCommitsAChangeSoTheRightBarHearsIt() {
        ClaudeConversation conversation;
        conversation.applyLine(assistantLine("claude-haiku-5-5", 1, 1000, 0, 1));
        conversation.commit();
        QSignalSpy changed(&conversation, &ClaudeConversation::changed);
        conversation.applyResult(QJsonObject{{"type", "result"}, {"num_turns", 1}, {"total_cost_usd", 0.01}});
        conversation.commit();
        QCOMPARE(changed.count(), 1);
    }

    void resetForgetsTheUsage() {
        ClaudeConversation conversation;
        feedLive(conversation, stream("a_plain_text"));
        conversation.reset();
        QVERIFY(!conversation.usage().known);
        QCOMPARE(conversation.usage().totalCostUsd, -1.0);
    }

    void unknownShapesAreSkippedWithoutAWord() {
        QTest::failOnWarning(QRegularExpression(".*"));
        ClaudeConversation conversation;
        conversation.applyLine(QJsonObject{{"type", "assistant"}, {"message", QJsonObject{{"model", "m"}, {"usage", "text"}}}});
        conversation.applyLine(QJsonObject{{"type", "assistant"}, {"message", QJsonObject{{"model", "m"}, {"usage", QJsonObject{{"input_tokens", "x"}}}}}});
        conversation.applyLine(QJsonObject{{"type", "cost-state"}, {"totalCostUSD", "free"}});
        conversation.applyResult(QJsonObject{{"modelUsage", 3}, {"total_cost_usd", QJsonValue()}});
        QVERIFY(conversation.usage().totalCostUsd <= 0);
    }
};

QTEST_GUILESS_MAIN(ClaudeUsageTests)
#include "claudeusage_tests.moc"

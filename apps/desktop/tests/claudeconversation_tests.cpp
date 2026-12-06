#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QtTest>

#include "claudeconversation.h"
#include "claudefake.h"

using testsupport::FakeClaudeFolder;

namespace {

// Feeds every line of a recorded transcript, as the follower does.
void feed(ClaudeConversation &conversation, const QByteArray &transcript) {
    for (const QByteArray &line : transcript.split('\n'))
        if (!line.trimmed().isEmpty())
            conversation.applyLine(QJsonDocument::fromJson(line).object());
    conversation.commit();
}

QByteArray fixture(const QString &name) {
    return FakeClaudeFolder::fixture("transcripts/" + name + ".jsonl");
}

// By value: the turns come out of turns() as a temporary. An entry or a
// section that is not there comes back with an empty id or title.
TraceEntry entryOf(const Turn &turn, const QString &id) {
    for (const TraceEntry &entry : turn.traceEntries)
        if (entry.id == id)
            return entry;
    return {};
}

TraceSection sectionOf(const TraceEntry &entry, const QString &title) {
    for (const TraceSection &section : entry.sections)
        if (section.title == title)
            return section;
    return {};
}

} // namespace

// A Claude Code Session's lines become the Turns and trace entries the chat
// draws, with no widget and no file in between.
class ClaudeConversationTests : public QObject {
    Q_OBJECT

private slots:
    void aPromptAndItsAnswerBecomeATurn() {
        ClaudeConversation conversation;
        feed(conversation, fixture("plain_two_turns"));
        const QList<Turn> turns = conversation.turns();
        QVERIFY(turns.size() >= 1);
        QCOMPARE(turns.first().route, QString("claude"));
        QCOMPARE(turns.first().text, QString("Reply with exactly: pong"));
        QCOMPARE(turns.first().message, QString("pong"));
        QCOMPARE(turns.first().status, QString("done"));
        QCOMPARE(turns.first().answeredBy.model, QString("claude-haiku-5-5"));
        // Harness context lines (attachments, queue operations, hooks) are not turns.
        QCOMPARE(turns.size(), 5);
        QCOMPARE(turns.at(1).text, QString("Now reply with exactly: ping"));
        QCOMPARE(turns.last().text, QString("Reply with exactly: x"));
    }

    void aToolCallIsATraceEntryWithItsResult() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const Turn turn = conversation.turns().first();
        QCOMPARE(turn.text, QString("Fix the failing test in the parser"));
        const TraceEntry read = entryOf(turn, "toolu_read");
        QVERIFY(!read.id.isEmpty());
        QCOMPARE(read.kind, QString("tool"));
        QCOMPARE(read.label, QString("Read"));
        QCOMPARE(read.source, QString("read"));
        QCOMPARE(read.summary, QString("src/parser.ts")); // relative to the session folder
        QCOMPARE(read.status, QString("done"));
        QCOMPARE(read.durationMs, qint64(500));
        const TraceSection result = sectionOf(read, "result");
        QVERIFY(!result.title.isEmpty());
        QVERIFY(result.text.contains("const a = 1;"));
    }

    void aBashCallShowsItsCommandAndOutput() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const TraceEntry bash = entryOf(conversation.turns().first(), "toolu_bash");
        QVERIFY(!bash.id.isEmpty());
        QCOMPARE(bash.summary, QString("pnpm test -- parser")); // first line only
        QCOMPARE(sectionOf(bash, "command").text, QString("pnpm test -- parser\necho done"));
        QVERIFY(sectionOf(bash, "command").code);
        QCOMPARE(sectionOf(bash, "output").text, QString("Tests: 2 passed, 2 total\ndone"));
    }

    void anEditShowsAsADiffFromItsStructuredPatch() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const TraceEntry edit = entryOf(conversation.turns().first(), "toolu_edit");
        QVERIFY(!edit.id.isEmpty());
        const TraceSection diff = sectionOf(edit, "diff");
        QVERIFY(!diff.title.isEmpty());
        QVERIFY(diff.diff);
        QCOMPARE(diff.text,
                 QString("@@ -1,5 +1,5 @@\n export function parse(input: string) {\n   const a = 1;\n-  const b = 2;\n+  const b = 3;\n   return a;"));
        QVERIFY(sectionOf(edit, "result").title.isEmpty()); // the "updated successfully" sentence is not repeated
    }

    void aWriteShowsItsContentAsAddedLines() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const TraceEntry write = entryOf(conversation.turns().first(), "toolu_write");
        QVERIFY(!write.id.isEmpty());
        QCOMPARE(sectionOf(write, "diff").text, QString("+first\n+second"));
    }

    void searchWebAndMcpCallsAreSummarisedByWhatTheyTarget() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const Turn turn = conversation.turns().first();
        QCOMPARE(entryOf(turn, "toolu_grep").summary, QString("parse\\( · src"));
        QCOMPARE(sectionOf(entryOf(turn, "toolu_grep"), "result").text, QString("src/parser.ts\nsrc/cli.ts"));
        QCOMPARE(entryOf(turn, "toolu_web").summary, QString("https://example.com/docs/parser"));
        QCOMPARE(entryOf(turn, "toolu_mcp").label, QString("github · list_issues"));
        QCOMPARE(entryOf(turn, "toolu_mcp").source, QString("mcp"));
        QVERIFY(sectionOf(entryOf(turn, "toolu_mcp"), "input").text.contains("acme/parser"));
    }

    void aFailedCallIsMarkedFailedWithItsError() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const TraceEntry web = entryOf(conversation.turns().first(), "toolu_web");
        QCOMPARE(web.status, QString("failed"));
        QCOMPARE(sectionOf(web, "error").text, QString("Request failed with status code 404"));
    }

    void textBeforeAToolCallIsNarrationAndTheClosingTextIsTheAnswer() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const Turn turn = conversation.turns().first();
        QCOMPARE(turn.message, QString("Fixed. The test passes now.\n\n- changed `b` to **3**\n- added a note file"));
        QCOMPARE(turn.traceEntries.first().kind, QString("message"));
        QCOMPARE(turn.traceEntries.first().summary, QString("I'll read the parser first."));
        // Empty thinking (a signature only) leaves no entry.
        for (const TraceEntry &entry : turn.traceEntries)
            QVERIFY(entry.kind != "thought");
    }

    void theTurnDurationComesFromTheSystemLine() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        QCOMPARE(conversation.turns().first().traceDurationMs, qint64(27100));
    }

    void aSubagentIsAnAgentEntryWithItsTypeDescriptionAndReport() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        const TraceEntry agent = entryOf(conversation.turns().first(), "toolu_agent");
        QVERIFY(!agent.id.isEmpty());
        QCOMPARE(agent.kind, QString("agent"));
        QCOMPARE(agent.label, QString("general-purpose"));
        QCOMPARE(agent.summary, QString("Check the changelog"));
        QCOMPARE(agent.status, QString("done"));
        QCOMPARE(agent.durationMs, qint64(5800));
        QCOMPARE(sectionOf(agent, "report").text, QString("The last entry is 0.3.1."));
    }

    void aBackgroundSubagentRunsUntilItsFilesSayItFinished() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        // The launch result says "async launched": nothing says it ended yet.
        conversation.setSubagents({{"toolu_bg", "general-purpose", "Lint every package", "claude-haiku-5-5", true, false}});
        const TraceEntry agent = entryOf(conversation.turns().first(), "toolu_bg");
        QCOMPARE(agent.status, QString("running"));
        QCOMPARE(agent.source, QString("claude-haiku-5-5"));
        conversation.setSubagents({{"toolu_bg", "general-purpose", "Lint every package", "claude-haiku-5-5", true, true}});
        QCOMPARE(entryOf(conversation.turns().first(), "toolu_bg").status, QString("done"));
    }

    void theLiveStreamsTaskNotificationEndsABackgroundSubagentWithoutAnyFile() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        // No transcript follower any more (the live process took over): the stream itself says it ended.
        QCOMPARE(entryOf(conversation.turns().first(), "toolu_bg").status, QString("pending"));
        conversation.applyLine({{"type", "system"}, {"subtype", "task_notification"}, {"tool_use_id", "toolu_bg"},
                                {"status", "completed"}, {"summary", "Linted"}});
        QCOMPARE(entryOf(conversation.turns().first(), "toolu_bg").status, QString("done"));
    }

    void aBackgroundSubagentThatFailedIsShownAsFailedNotDone() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        conversation.applyLine({{"type", "system"}, {"subtype", "task_notification"}, {"tool_use_id", "toolu_bg"},
                                {"status", "failed"}, {"summary", "Lint crashed"}});
        QCOMPARE(entryOf(conversation.turns().first(), "toolu_bg").status, QString("failed"));
    }

    void aCallWithoutAResultRunsOnlyWhileTheSessionIsWorking() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        QCOMPARE(conversation.turns().size(), 2);
        Turn second = conversation.turns().last();
        QCOMPARE(second.text, QString("Now run the linter"));
        QCOMPARE(second.traceEntries.first().status, QString("pending")); // saved or idle: not pulsing
        QCOMPARE(second.status, QString("done"));
        conversation.setRunning(true);
        second = conversation.turns().last();
        QCOMPARE(second.traceEntries.first().status, QString("running"));
        QCOMPARE(second.status, QString("running"));
        QVERIFY(second.isOpen());
        // Only the last turn is ever open.
        QCOMPARE(conversation.turns().first().status, QString("done"));
    }

    void anInterruptionMarksTheTurnInterrupted() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_trace_session"));
        feed(conversation, fixture("interrupt"));
        QCOMPARE(conversation.turnCount(), 2); // no turn of its own
        QCOMPARE(conversation.turns().last().status, QString("interrupted"));
    }

    void anApiErrorFailsTheTurnWithItsCode() {
        ClaudeConversation conversation;
        feed(conversation, fixture("api_error"));
        const Turn turn = conversation.turns().first();
        QCOMPARE(turn.status, QString("failed"));
        QCOMPARE(turn.errorCode, QString("rate_limit"));
        QCOMPARE(turn.message, QString("You've hit your limit"));
        QVERIFY(turn.answeredBy.model.isEmpty()); // "<synthetic>" is not a model
    }

    void aSlashCommandIsATurnNamedByItsCommandAndItsLocalOutputIsTheAnswer() {
        ClaudeConversation conversation;
        feed(conversation, fixture("compact_and_local_commands"));
        QList<Turn> turns = conversation.turns();
        QVERIFY(turns.size() >= 3);
        QCOMPARE(turns.first().text, QString("/context"));
        QVERIFY(turns.first().message.startsWith("## Context Usage"));
        QVERIFY(!turns.first().message.contains("local-command-stdout"));
        bool greet = false;
        for (const Turn &turn : turns)
            greet = greet || turn.text == "/greet Ana";
        QVERIFY(greet);
        // The compaction leaves a mark and its summary is not a user message.
        for (const Turn &turn : turns)
            QVERIFY(!turn.text.startsWith("This session is being continued"));
    }

    void aRecordedSubagentSessionGivesADoneAgentEntryWithItsReport() {
        ClaudeConversation conversation;
        feed(conversation, fixture("subagent_parent"));
        const Turn turn = conversation.turns().first();
        const TraceEntry agent = entryOf(turn, "toolu_01ViYayLfTzbhgcXSEtaiMKt");
        QCOMPARE(agent.kind, QString("agent"));
        QCOMPARE(agent.label, QString("general-purpose"));
        QCOMPARE(agent.summary, QString("Sub-pong reply test"));
        QCOMPARE(agent.status, QString("done"));
        QCOMPARE(sectionOf(agent, "report").text, QString("sub-pong"));
        QVERIFY(turn.message.startsWith("The subagent replied"));
    }

    void aRecordedWriteSessionShowsTheWrittenFileAsAnAddedLine() {
        ClaudeConversation conversation;
        feed(conversation, fixture("tool_use_write_with_permission"));
        QCOMPARE(conversation.turnCount(), 2);
        const Turn turn = conversation.turns().first();
        const TraceEntry write = entryOf(turn, "toolu_01Uyj3YVNfXyFYbFnGc9PjSc");
        QCOMPARE(write.summary, QString("c1.txt"));
        QCOMPARE(sectionOf(write, "diff").text, QString("+one"));
        QCOMPARE(turn.message, QString("done"));
    }

    void aToolResultInTheLiveStreamUsesItsOwnKeyName() {
        ClaudeConversation conversation;
        feed(conversation, fixture("live_stream_edit"));
        QCOMPARE(sectionOf(conversation.turns().first().traceEntries.first(), "diff").text, QString("@@ -1,1 +1,1 @@\n-a\n+b"));
    }

    void aSubagentsOwnTrafficIsNotPartOfTheConversation() {
        ClaudeConversation conversation;
        feed(conversation, fixture("subagent_traffic"));
        QCOMPARE(conversation.turns().first().message, QString("done"));
    }

    void changedFiresOncePerCommitAndNotWhenNothingChanged() {
        ClaudeConversation conversation;
        QSignalSpy spy(&conversation, &ClaudeConversation::changed);
        feed(conversation, fixture("tool_trace_session"));
        QCOMPARE(spy.count(), 1);
        conversation.commit();
        QCOMPARE(spy.count(), 1);
        conversation.setRunning(true);
        conversation.commit();
        QCOMPARE(spy.count(), 2);
    }

    void aLongResultIsCutWithAnEllipsisLine() {
        ClaudeConversation conversation;
        feed(conversation, fixture("read_call"));
        QJsonObject block{{"type", "tool_result"}, {"tool_use_id", "t1"}, {"content", QString(20000, 'x')}};
        conversation.applyLine({{"type", "user"}, {"uuid", "u2"}, {"message", QJsonObject{{"content", QJsonArray{block}}}}});
        conversation.commit();
        const QString text = sectionOf(conversation.turns().first().traceEntries.first(), "result").text;
        QVERIFY(text.size() < 8100);
        QVERIFY(text.endsWith(QChar(0x2026)));
    }

    // ---- The live process (ticket 272) ----

    void aMessageSentFromHereStartsATurnWithItsOwnUuid() {
        ClaudeConversation conversation;
        conversation.addPrompt("u-1", "Fix the bug");
        conversation.commit();
        QCOMPARE(conversation.turns().size(), 1);
        QCOMPARE(conversation.turns().first().id, QString("u-1"));
        QCOMPARE(conversation.turns().first().text, QString("Fix the bug"));
        QCOMPARE(conversation.turns().first().route, QString("claude"));
    }

    void textStreamingInShowsAsTheAnswerAndTheFinishedBlockReplacesIt() {
        ClaudeConversation conversation;
        conversation.setRunning(true);
        conversation.addPrompt("u-1", "hi");
        conversation.applyLine({{"type", "stream_event"},
                                {"event", QJsonObject{{"type", "content_block_delta"},
                                                      {"delta", QJsonObject{{"type", "text_delta"}, {"text", "Hel"}}}}}});
        conversation.applyLine({{"type", "stream_event"},
                                {"event", QJsonObject{{"type", "content_block_delta"},
                                                      {"delta", QJsonObject{{"type", "text_delta"}, {"text", "lo"}}}}}});
        conversation.commit();
        QCOMPARE(conversation.turns().first().message, QString("Hello"));
        QCOMPARE(conversation.turns().first().status, QString("running"));
        conversation.applyLine({{"type", "assistant"},
                                {"message", QJsonObject{{"content", QJsonArray{QJsonObject{{"type", "text"}, {"text", "Hello there"}}}}}}});
        conversation.commit();
        QCOMPARE(conversation.turns().first().message, QString("Hello there")); // not "Hello" twice
    }

    void partialTextOfASubagentIsNotTheAnswer() {
        ClaudeConversation conversation;
        conversation.addPrompt("u-1", "hi");
        conversation.applyLine({{"type", "stream_event"},
                                {"parent_tool_use_id", "toolu_agent"},
                                {"event", QJsonObject{{"type", "content_block_delta"},
                                                      {"delta", QJsonObject{{"type", "text_delta"}, {"text", "inner"}}}}}});
        conversation.commit();
        QCOMPARE(conversation.turns().first().message, QString());
    }

    void twoQueuedMessagesTakenTogetherAreOneTurnLikeTheCliRunsThem() {
        ClaudeConversation conversation;
        conversation.addPrompt("u-1", "first");
        conversation.endTurn({});
        conversation.addPrompt("u-2", "second", true);
        conversation.addPrompt("u-3", "third", true); // started with u-2, before any answer
        conversation.commit();
        QCOMPARE(conversation.turns().size(), 2);
        QCOMPARE(conversation.turns().last().text, QString("second\nthird"));
        // Once the answer began, a message is a turn of its own.
        conversation.applyLine({{"type", "assistant"},
                                {"message", QJsonObject{{"content", QJsonArray{QJsonObject{{"type", "text"}, {"text", "ok"}}}}}}});
        conversation.addPrompt("u-4", "fourth", true);
        QCOMPARE(conversation.turns().size(), 3);
    }

    void anInterruptedTurnIsInterruptedNotFailed() {
        ClaudeConversation conversation;
        conversation.addPrompt("u-1", "count");
        ClaudeConversation::TurnEnd end;
        end.interrupted = true;
        end.durationMs = 1200;
        conversation.endTurn(end);
        conversation.commit();
        QCOMPARE(conversation.turns().first().status, QString("interrupted"));
        QCOMPARE(conversation.turns().first().traceDurationMs, qint64(1200));
    }

    void aFailedTurnKeepsItsErrorCodeAndTheEndOfATurnRecordsItsUsage() {
        ClaudeConversation conversation;
        conversation.addPrompt("u-1", "go");
        ClaudeConversation::TurnEnd end;
        end.failed = true;
        end.errorCode = "rate_limit";
        end.usage = {{"costUsd", 0.0123}, {"outputTokens", 40}};
        conversation.endTurn(end);
        conversation.commit();
        QCOMPARE(conversation.turns().first().status, QString("failed"));
        QCOMPARE(conversation.turns().first().errorCode, QString("rate_limit"));
        QCOMPARE(conversation.usageOf("u-1").value("outputTokens").toInt(), 40);
        QCOMPARE(conversation.usageOf("nope"), QVariantMap());
    }
};

QTEST_GUILESS_MAIN(ClaudeConversationTests)
#include "claudeconversation_tests.moc"

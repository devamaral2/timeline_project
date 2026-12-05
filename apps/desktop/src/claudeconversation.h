#pragma once

#include <QHash>
#include <QJsonObject>
#include <QList>
#include <QObject>
#include <QString>

#include "domain.h"

// The conversation of one Claude Code Session as the chat draws it: `Turn`s
// with the same trace entries the Turn view already knows (the user's message,
// one entry per tool with its expandable result, subagents with their state,
// and the answer in markdown). It is a reducer: operations go in, `turns()`
// comes out, and `changed()` fires once per `commit()`.
//
// Two sources feed it with the same operations, because Claude Code writes the
// same message objects in both places:
//   - the transcript on disk (`ClaudeTranscriptFollower`, read-only sessions
//     and the history of a resumed one), through `applyLine`;
//   - the live `claude` process (stream-json, ticket #272), through `applyLine`
//     for its `user` / `assistant` / `stream_event` lines (the transcript's
//     `toolUseResult` is `tool_use_result` there; both are read; a text delta shows
//     as the answer until the whole block arrives), `addPrompt` for the messages the
//     user sent from here and `endTurn` for its `result`.
// The line formats are Claude Code's own and change between versions: unknown
// types, blocks and fields are skipped without a word. See
// .agents/local/claude-code/files.md (section 1) and protocol.md (section 3).
//
// Mapping (what the chat draws):
//   turn id          the user line's `uuid` (stable across appends)
//   turn.route       "claude"; turn.text the prompt as typed (a slash command as `/name args`)
//   turn.message     the closing text of the answer; text said before a tool call
//                    moves into a trace entry of kind "message" (narration)
//   trace entry      kind "tool" (source = the tool name in lower case, label = the
//                    name as Claude Code writes it, an MCP tool as its own name
//                    after `mcp__<server>__`), kind "agent" for the Agent/Task tool
//                    (label = subagent type, source = model, summary = description),
//                    kind "thought" for thinking with text, "routing" for a
//                    compaction. Sections carry no translated word: their title is
//                    a key (input, command, output, result, error, diff, report)
//                    that the QML translates; a "diff" section has `diff` set.
//   entry status     pending (no result yet, nothing running), running (no result
//                    yet and the session is working), done, failed (is_error)
// Known limits: the lines are shown in file order (a rewind leaves its old
// branch in the list); messages queued mid-turn (`attachment/queued_command`)
// and the text of a subagent are not shown.
class ClaudeConversation : public QObject {
    Q_OBJECT

public:
    // What the subagent files say about a subagent
    // (`<session>/subagents/agent-<id>.meta.json`).
    struct Subagent {
        QString toolUseId; // the Agent tool_use that started it
        QString agentType;
        QString description;
        QString model;
        bool background = false;
        bool finished = false;
    };

    explicit ClaudeConversation(QObject *parent = nullptr) : QObject(parent) {}

    // One JSON line of a transcript or of the stream-json stdout. Does not emit.
    void applyLine(const QJsonObject &line);
    // A turn ended (stream-json `result`): `failed` is `is_error`, `errorCode` the
    // assistant line's `error` (empty when none), `durationMs` -1 when unknown.
    void endTurn(bool failed, const QString &errorCode = {}, qint64 durationMs = -1);
    // The same, with what the end of a turn records (ticket 272).
    struct TurnEnd {
        bool failed = false;
        // The user stopped it (`terminal_reason aborted_*`): not a failure.
        bool interrupted = false;
        QString errorCode;
        qint64 durationMs = -1;
        // Tokens and cost of the turn, as the process reported them (see ClaudeLiveSession).
        QVariantMap usage;
    };
    void endTurn(const TurnEnd &end);
    // What the end of a turn recorded: {} for a turn that has none yet.
    QVariantMap usageOf(const QString &turnId) const;

    // A message the user sent from here, taken into a turn now (`command_lifecycle
    // started`, or at once when the session is idle). `merge`: the CLI runs messages
    // queued together as one turn; when the last turn has no answer yet and was
    // itself started by such a message, the text joins it (one line each).
    void addPrompt(const QString &uuid, const QString &text, bool merge = false);
    // Emits changed() when anything changed since the last commit.
    void commit();
    // Forgets the turns (a file that shrank is read again from the start).
    void reset();

    // The session is working: the last turn is open and its calls without a
    // result are running. Set from the catalog (`busy`) or the live process.
    void setRunning(bool running);
    bool running() const { return m_running; }
    // Replaces what is known about the subagents.
    void setSubagents(const QList<Subagent> &subagents);

    QList<Turn> turns() const;
    int turnCount() const { return int(m_turns.size()); }
    // The folder of the last line that had one.
    QString cwd() const { return m_cwd; }

signals:
    void changed();

private:
    struct Position {
        int turn = -1;
        int entry = -1;
    };
    struct TurnState {
        Turn turn;
        qint64 startedMs = 0;
        qint64 lastMs = 0;
        bool hasDuration = false;
        bool ended = false;
        bool fromHere = false; // started by addPrompt
        QVariantMap usage;
    };
    struct ToolState {
        qint64 startedMs = 0;
        QString name;
        QJsonObject input;
        bool background = false;
        bool resultSeen = false;
        bool asyncLaunched = false;
    };

    void applyUser(const QJsonObject &line);
    void applyAssistant(const QJsonObject &line);
    void applySystem(const QJsonObject &line);
    void applyStreamEvent(const QJsonObject &event);
    void applyToolResult(const QJsonObject &block, const QJsonObject &line, qint64 atMs);
    void startTurn(const QJsonObject &line, const QString &text);
    void addText(const QString &text);
    void flushNarration();
    void addEntry(const TraceEntry &entry, const ToolState &state);
    TurnState *last() { return m_turns.isEmpty() ? nullptr : &m_turns.last(); }
    void touch(qint64 atMs);
    void markDirty() { m_dirty = true; }

    QString m_partial; // the text of the block being streamed, not yet a whole `assistant` line
    QList<TurnState> m_turns;
    QHash<QString, Position> m_positions; // tool_use id -> where its entry is
    QHash<QString, ToolState> m_tools;
    QHash<QString, Subagent> m_subagents; // by tool_use id
    QString m_cwd;
    bool m_running = false;
    bool m_dirty = false;
    int m_anonymous = 0;
};

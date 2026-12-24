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
// What a tool call is about to do, as the trace entry it will become (a permission card
// shows it before the tool runs): the same summary and sections, plus, for a Write, Edit
// or MultiEdit, the diff it would make. `cwd` shortens the paths.
TraceEntry claudeToolPreview(const QString &name, const QJsonObject &input, const QString &cwd);

// The same for a tool call of a program that tells it in the Agent Client Protocol (ADR 0089): `name` and `kind`
// (execute, edit, read, search, fetch, ...) say what it is, `title` is the program's own words for it, `rawInput`
// its arguments, `content` what it says it will do or did (diff blocks of an edit). The entry is pending.
TraceEntry agentToolEntry(const QString &id, const QString &name, const QString &kind, const QString &title, const QJsonObject &rawInput,
                          const QJsonArray &content, const QString &cwd);
// The sections the answer of such a tool adds: its output (text of `content`, else `rawOutput`) and, for an edit, its diff when
// the entry has none yet.
QList<TraceSection> agentToolResult(const QString &kind, const QJsonArray &content, const QJsonValue &rawOutput, bool hasDiff);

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
        bool failed = false; // it ended with `failed` (a live `task_notification`)
    };

    // What the right bar's Context says (ticket 273), all of it reported by Claude
    // Code itself: the last request's size from the `usage` of the last assistant
    // line (transcript or live), the window from a live `result`'s `modelUsage`
    // (or `setContextWindow`), the cost from the live `result`s and, for a session
    // read from disk, the `cost-state` line. -1 / 0 mean "not reported".
    struct Usage {
        bool known = false;
        QString model;
        qint64 input = 0;         // `input_tokens` of the last request (the uncached part)
        qint64 cacheRead = 0;     // `cache_read_input_tokens`
        qint64 cacheCreation = 0; // `cache_creation_input_tokens`
        qint64 output = 0;        // `output_tokens` of that request
        qint64 contextWindow = 0; // 0: nobody said
        double turnCostUsd = -1;  // the last turn (a live `result`, step of `total_cost_usd`)
        double totalCostUsd = -1; // the process (live) or the last `cost-state` (transcript)
        // In the window: what the request carried in (the answer is not in it yet).
        qint64 used() const { return input + cacheRead + cacheCreation; }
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
    // The stream-json `result` line of a turn: cost (`total_cost_usd` is cumulative
    // for the process, so the turn cost is the step from the last one; a local
    // command, `num_turns` 0, is not a turn) and the model's window
    // (`modelUsage.<model>.contextWindow`). Not part of applyLine on purpose: calling
    // it twice for one line would read as a turn that cost nothing. Does not emit.
    void applyResult(const QJsonObject &result);
    // A new `claude` process serves this conversation (resume, fork, restart for a
    // model change): its `total_cost_usd` counts from zero again.
    void newProcess();
    // The window of the model, when the live client knows it better than the line
    // (`get_context_usage` `maxTokens`). 0 forgets it.
    void setContextWindow(qint64 tokens);
    Usage usage() const { return m_usage; }
    // ---- What a program that is not Claude Code tells (ADR 0089) ----
    // It does not write Claude's stream-json lines: its client calls these, which draw the same turns.
    // The turn the answer belongs to is the last one (`addPrompt` made it).
    // Text the program is writing now: shown at the end of the answer as it comes.
    void streamAnswer(const QString &delta);
    // The text streamed so far is whole: it joins the answer (or, when a tool follows, becomes narration).
    void sealAnswer();
    // A thought of the model, whole.
    void addThought(const QString &text);
    // A tool the program started (an entry of `agentToolEntry`). Nothing happens for an id already drawn.
    void startTool(const TraceEntry &entry);
    // The tool answered: `failed`, and the sections its answer adds.
    void finishTool(const QString &id, bool failed, const QList<TraceSection> &sections);
    // The program told more about a tool that has no answer yet (its arguments came after its start): the entry's summary and
    // sections become the ones of `fresh`.
    void refreshTool(const TraceEntry &fresh);
    bool hasTool(const QString &id) const { return m_positions.contains(id); }
    // The model that answers the last turn: `provider` and `model` as the program names them.
    void setAnsweredBy(const QString &provider, const QString &model);
    // The folder paths are shown relative to.
    void setCwd(const QString &cwd) { m_cwd = cwd; }
    // The last turn failed before it could be answered (the program ended, would not ask): `code` is for the screen.
    void failLastTurn(const QString &code);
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
    // The id and the content of the last turn as the reducer holds it (no copy of the others), "" / an
    // empty turn without one. The local chat's report (ticket 288) reads these as a turn changes.
    QString lastTurnId() const { return m_turns.isEmpty() ? QString() : m_turns.last().turn.id; }
    Turn lastTurn() const { return m_turns.isEmpty() ? Turn() : m_turns.last().turn; }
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
    void applyCostState(const QJsonObject &line);
    void applyUsage(const QJsonObject &message);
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
    Usage m_usage;
    double m_processCost = 0; // the last `total_cost_usd` of the live process
    bool m_running = false;
    bool m_dirty = false;
    int m_anonymous = 0;
};

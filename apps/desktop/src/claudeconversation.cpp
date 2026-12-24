#include "claudeconversation.h"

#include <QDateTime>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>

#include <algorithm>

#include "claudetranscript.h"
#include "redaction.h"

namespace {

// A result longer than this is cut (a Read of a big file is not a thing to
// carry through the model): the chat shows the head and an ellipsis line.
constexpr int kMaxSectionChars = 8000;
constexpr int kMaxSummaryChars = 140;

QString str(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

qint64 millis(const QString &iso) {
    if (iso.isEmpty())
        return 0;
    const QDateTime when = QDateTime::fromString(iso, Qt::ISODateWithMs);
    return when.isValid() ? when.toMSecsSinceEpoch() : 0;
}

QString clip(const QString &text) {
    if (text.size() <= kMaxSectionChars)
        return text;
    return text.left(kMaxSectionChars) + QStringLiteral("\n…");
}

QString firstLine(const QString &text) {
    QString line = text.section('\n', 0, 0).simplified();
    if (line.size() > kMaxSummaryChars) {
        // This line is reported for a local chat: the secrets go before the cut, which could halve one.
        line = redactSecrets(line);
        if (line.size() > kMaxSummaryChars)
            line = line.left(kMaxSummaryChars - 1).trimmed() + QChar(0x2026);
    }
    return line;
}

// The path as the session sees it: relative to its folder when inside it.
QString shortPath(const QString &path, const QString &cwd) {
    if (!cwd.isEmpty() && path.startsWith(cwd + '/'))
        return path.mid(cwd.size() + 1);
    return path;
}

// A tool result's `content`: a string, or blocks of which the text ones count.
QString resultText(const QJsonValue &content) {
    if (content.isString())
        return content.toString();
    QStringList parts;
    for (const QJsonValue &block : content.toArray()) {
        const QJsonObject item = block.toObject();
        if (str(item.value("type")) == "text")
            parts << str(item.value("text"));
    }
    return parts.join('\n');
}

QString compactJson(const QJsonObject &object) {
    return QString::fromUtf8(QJsonDocument(object).toJson(QJsonDocument::Indented)).trimmed();
}

QString diffFromPatch(const QJsonArray &patch) {
    QStringList out;
    for (const QJsonValue &value : patch) {
        const QJsonObject hunk = value.toObject();
        out << QStringLiteral("@@ -%1,%2 +%3,%4 @@")
                   .arg(hunk.value("oldStart").toInt())
                   .arg(hunk.value("oldLines").toInt())
                   .arg(hunk.value("newStart").toInt())
                   .arg(hunk.value("newLines").toInt());
        for (const QJsonValue &line : hunk.value("lines").toArray())
            out << line.toString();
    }
    return out.join('\n');
}

QString prefixed(const QString &text, QChar mark) {
    if (text.isEmpty())
        return {};
    QStringList lines = text.split('\n');
    for (QString &line : lines)
        line.prepend(mark);
    return lines.join('\n');
}

// What an edit looks like when the result carries no patch: the old text
// removed, the new text added.
QString diffFromStrings(const QString &before, const QString &after) {
    QStringList out;
    if (!before.isEmpty())
        out << prefixed(before, '-');
    if (!after.isEmpty())
        out << prefixed(after, '+');
    return out.join('\n');
}

bool isAgentTool(const QString &name) {
    return name == "Agent" || name == "Task";
}

bool isEditTool(const QString &name) {
    return name == "Edit" || name == "Write" || name == "MultiEdit" || name == "NotebookEdit";
}

// The entry a tool call starts as: no result yet.
TraceEntry entryFor(const QString &id, const QString &name, const QJsonObject &input, const QString &cwd) {
    TraceEntry entry;
    entry.id = id;
    entry.status = "pending";
    entry.kind = "tool";
    entry.label = name;
    entry.source = name.toLower();
    if (isAgentTool(name)) {
        entry.kind = "agent";
        entry.label = str(input.value("subagent_type"));
        entry.summary = str(input.value("description"));
        if (const QString prompt = str(input.value("prompt")); !prompt.isEmpty())
            entry.sections << TraceSection{"prompt", clip(prompt), false, false};
        return entry;
    }
    if (name.startsWith("mcp__")) {
        const QStringList parts = name.split("__");
        entry.label = parts.size() >= 3 ? parts[1] + QStringLiteral(" · ") + parts.mid(2).join("__") : name;
        entry.source = "mcp";
        entry.sections << TraceSection{"input", clip(compactJson(input)), true, false};
        return entry;
    }
    const QString path = str(input.value("file_path")).isEmpty() ? str(input.value("notebook_path")) : str(input.value("file_path"));
    if (name == "Bash") {
        entry.summary = firstLine(str(input.value("command")));
        entry.sections << TraceSection{"command", clip(str(input.value("command"))), true, false};
    } else if (!path.isEmpty()) {
        entry.summary = shortPath(path, cwd);
    } else if (name == "Grep") {
        const QString where = str(input.value("path"));
        entry.summary = str(input.value("pattern"));
        if (!where.isEmpty())
            entry.summary += QStringLiteral(" · ") + shortPath(where, cwd);
    } else if (name == "Glob") {
        entry.summary = str(input.value("pattern"));
    } else if (name == "WebFetch") {
        entry.summary = str(input.value("url"));
    } else if (name == "WebSearch") {
        entry.summary = str(input.value("query"));
    } else {
        for (auto it = input.begin(); it != input.end() && entry.summary.isEmpty(); ++it)
            entry.summary = firstLine(it.value().isString() ? it.value().toString() : QString());
        if (!input.isEmpty())
            entry.sections << TraceSection{"input", clip(compactJson(input)), true, false};
    }
    return entry;
}

// "<command-name>x</command-name>"-style output of a local command, as text.
QString localOutput(QString text) {
    static const QRegularExpression tag("</?local-command-(stdout|stderr)>");
    text.remove(tag);
    return text.trimmed();
}

} // namespace

TraceEntry claudeToolPreview(const QString &name, const QJsonObject &input, const QString &cwd) {
    TraceEntry entry = entryFor(QStringLiteral("preview"), name, input, cwd);
    entry.status = "pending";
    if (isEditTool(name)) {
        QString diff;
        if (name == "Write")
            diff = prefixed(str(input.value("content")), '+');
        else if (name == "Edit")
            diff = diffFromStrings(str(input.value("old_string")), str(input.value("new_string")));
        else if (name == "MultiEdit")
            for (const QJsonValue &edit : input.value("edits").toArray()) {
                const QJsonObject item = edit.toObject();
                const QString part = diffFromStrings(str(item.value("old_string")), str(item.value("new_string")));
                diff += (diff.isEmpty() || part.isEmpty() ? QString() : QStringLiteral("\n")) + part;
            }
        if (!diff.isEmpty())
            entry.sections << TraceSection{"diff", clip(diff), false, true};
    }
    return entry;
}

TraceEntry agentToolEntry(const QString &id, const QString &name, const QString &kind, const QString &title, const QJsonObject &rawInput,
                          const QJsonArray &content, const QString &cwd) {
    TraceEntry entry;
    entry.id = id;
    entry.status = "pending";
    entry.kind = "tool";
    entry.label = name.isEmpty() ? (kind.isEmpty() ? title : kind) : name;
    entry.source = (name.isEmpty() ? kind : name).toLower();
    const auto text = [&rawInput](std::initializer_list<const char *> keys) {
        for (const char *key : keys)
            if (const QString value = str(rawInput.value(key)); !value.isEmpty())
                return value;
        return QString();
    };
    const QString path = text({"path", "filePath", "file_path"});
    if (kind == "execute") {
        const QString command = text({"command", "cmd"});
        entry.summary = firstLine(command.isEmpty() ? title : command);
        if (!command.isEmpty())
            entry.sections << TraceSection{"command", clip(command), true, false};
    } else if (kind == "edit" || kind == "delete" || kind == "move") {
        entry.summary = path.isEmpty() ? firstLine(title) : shortPath(path, cwd);
        QString diff;
        for (const QJsonValue &value : content) {
            const QJsonObject block = value.toObject();
            if (str(block.value("type")) != "diff")
                continue;
            const QString part = diffFromStrings(str(block.value("oldText")), str(block.value("newText")));
            diff += (diff.isEmpty() || part.isEmpty() ? QString() : QStringLiteral("\n")) + part;
        }
        if (diff.isEmpty() && (!text({"newString"}).isEmpty() || !text({"oldString"}).isEmpty()))
            diff = diffFromStrings(text({"oldString"}), text({"newString"}));
        if (diff.isEmpty() && !text({"content"}).isEmpty())
            diff = prefixed(text({"content"}), '+');
        if (!diff.isEmpty())
            entry.sections << TraceSection{"diff", clip(diff), false, true};
    } else if (kind == "read") {
        entry.summary = path.isEmpty() ? firstLine(title) : shortPath(path, cwd);
    } else if (kind == "fetch") {
        const QString url = text({"url"});
        entry.summary = firstLine(url.isEmpty() ? title : url);
    } else if (kind == "search") {
        const QString what = text({"pattern", "query"});
        entry.summary = firstLine(what.isEmpty() ? title : what);
    } else {
        entry.summary = firstLine(title);
        if (!rawInput.isEmpty())
            entry.sections << TraceSection{"input", clip(compactJson(rawInput)), true, false};
    }
    return entry;
}

QList<TraceSection> agentToolResult(const QString &kind, const QJsonArray &content, const QJsonValue &rawOutput, bool hasDiff) {
    QStringList parts;
    QString diff;
    for (const QJsonValue &value : content) {
        const QJsonObject block = value.toObject();
        const QString type = str(block.value("type"));
        if (type == "content") {
            const QJsonObject inner = block.value("content").toObject();
            if (str(inner.value("type")) == "text")
                parts << str(inner.value("text"));
        } else if (type == "diff" && !hasDiff) {
            const QString part = diffFromStrings(str(block.value("oldText")), str(block.value("newText")));
            diff += (diff.isEmpty() || part.isEmpty() ? QString() : QStringLiteral("\n")) + part;
        }
    }
    QString text = parts.join('\n');
    if (text.trimmed().isEmpty()) {
        if (rawOutput.isString())
            text = rawOutput.toString();
        else if (rawOutput.isObject()) {
            const QJsonObject object = rawOutput.toObject();
            text = object.value("output").isString() ? object.value("output").toString() : QString();
        }
    }
    QList<TraceSection> sections;
    if (!diff.isEmpty())
        sections << TraceSection{"diff", clip(diff), false, true};
    if (!text.trimmed().isEmpty())
        sections << TraceSection{kind == "execute" ? "output" : "result", clip(text), kind == "execute", false};
    return sections;
}

// ---- Operations ----

void ClaudeConversation::reset() {
    m_turns.clear();
    m_positions.clear();
    m_tools.clear();
    m_cwd.clear();
    m_partial.clear();
    m_usage = {};
    m_processCost = 0;
    markDirty();
}

void ClaudeConversation::commit() {
    if (!m_dirty)
        return;
    m_dirty = false;
    emit changed();
}

void ClaudeConversation::setRunning(bool running) {
    if (m_running == running)
        return;
    m_running = running;
    if (!running)
        m_partial.clear();
    markDirty();
}

void ClaudeConversation::setSubagents(const QList<Subagent> &subagents) {
    QHash<QString, Subagent> next;
    for (const Subagent &subagent : subagents)
        if (!subagent.toolUseId.isEmpty())
            next.insert(subagent.toolUseId, subagent);
    if (next.size() == m_subagents.size()) {
        bool same = true;
        for (auto it = next.cbegin(); same && it != next.cend(); ++it) {
            const Subagent other = m_subagents.value(it.key());
            same = other.agentType == it->agentType && other.description == it->description && other.model == it->model
                   && other.background == it->background && other.finished == it->finished && other.failed == it->failed && m_subagents.contains(it.key());
        }
        if (same)
            return;
    }
    m_subagents = next;
    markDirty();
}

void ClaudeConversation::touch(qint64 atMs) {
    if (TurnState *state = last(); state && atMs > 0) {
        if (state->startedMs == 0)
            state->startedMs = atMs;
        state->lastMs = qMax(state->lastMs, atMs);
    }
}

void ClaudeConversation::applyLine(const QJsonObject &line) {
    if (line.isEmpty())
        return;
    // A subagent's own traffic (stream-json marks it with the Agent call's id).
    if (line.value("isSidechain").toBool() || !str(line.value("parent_tool_use_id")).isEmpty())
        return;
    if (const QString cwd = str(line.value("cwd")); !cwd.isEmpty())
        m_cwd = cwd;
    const QString type = str(line.value("type"));
    if (type == "stream_event") {
        applyStreamEvent(line.value("event").toObject());
        return;
    }
    if (type == "user")
        applyUser(line);
    else if (type == "assistant")
        applyAssistant(line);
    else if (type == "system")
        applySystem(line);
    else if (type == "cost-state")
        applyCostState(line);
}

// The transcript's own total, written when a process ends: the last one wins.
void ClaudeConversation::applyCostState(const QJsonObject &line) {
    const QJsonValue cost = line.value("totalCostUSD");
    if (!cost.isDouble() || cost.toDouble() < 0 || cost.toDouble() == m_usage.totalCostUsd)
        return;
    m_usage.totalCostUsd = cost.toDouble();
    markDirty();
}

void ClaudeConversation::applyUsage(const QJsonObject &message) {
    const QString model = str(message.value("model"));
    const QJsonValue value = message.value("usage");
    if (!value.isObject() || model.isEmpty() || model == "<synthetic>")
        return;
    const QJsonObject usage = value.toObject();
    auto count = [&usage](const char *key) { return qint64(usage.value(QLatin1String(key)).toDouble()); };
    Usage next = m_usage;
    next.input = count("input_tokens");
    next.cacheRead = count("cache_read_input_tokens");
    next.cacheCreation = count("cache_creation_input_tokens");
    next.output = count("output_tokens");
    // A line with no request size is not a request (an error stub, a shape we do not know).
    if (next.used() <= 0)
        return;
    next.known = true;
    next.model = model;
    if (next.input == m_usage.input && next.cacheRead == m_usage.cacheRead && next.cacheCreation == m_usage.cacheCreation
        && next.output == m_usage.output && next.model == m_usage.model && m_usage.known)
        return;
    m_usage = next;
    markDirty();
}

void ClaudeConversation::applyResult(const QJsonObject &result) {
    Usage next = m_usage;
    const QJsonValue total = result.value("total_cost_usd");
    if (total.isDouble() && total.toDouble() >= 0) {
        // A local command (`/context`, `/model`) is no turn: its cost is the same total again.
        if (result.value("num_turns").toInt(1) > 0)
            next.turnCostUsd = qMax(0.0, total.toDouble() - m_processCost);
        m_processCost = total.toDouble();
        next.totalCostUsd = total.toDouble();
    }
    // One entry per model that answered; the first is the main one.
    const QJsonObject models = result.value("modelUsage").toObject();
    for (auto it = models.constBegin(); it != models.constEnd(); ++it) {
        const qint64 window = qint64(it.value().toObject().value("contextWindow").toDouble());
        if (window > 0 && (it.key() == next.model || next.contextWindow == 0))
            next.contextWindow = window;
    }
    if (next.turnCostUsd == m_usage.turnCostUsd && next.totalCostUsd == m_usage.totalCostUsd
        && next.contextWindow == m_usage.contextWindow)
        return;
    m_usage = next;
    markDirty();
}

void ClaudeConversation::newProcess() {
    m_processCost = 0;
}

void ClaudeConversation::setContextWindow(qint64 tokens) {
    tokens = qMax<qint64>(0, tokens);
    if (tokens == m_usage.contextWindow)
        return;
    m_usage.contextWindow = tokens;
    markDirty();
}

// The partial messages of the live process: a text delta is the answer until the
// whole block arrives as an `assistant` line.
void ClaudeConversation::applyStreamEvent(const QJsonObject &event) {
    const QString type = str(event.value("type"));
    if (type == "content_block_delta") {
        const QJsonObject delta = event.value("delta").toObject();
        if (str(delta.value("type")) != "text_delta")
            return;
        m_partial += str(delta.value("text"));
        markDirty();
    } else if ((type == "message_start" || type == "content_block_start" || type == "message_stop") && !m_partial.isEmpty()) {
        m_partial.clear();
        markDirty();
    }
}

void ClaudeConversation::addPrompt(const QString &uuid, const QString &text, bool merge) {
    m_partial.clear();
    if (merge) {
        if (TurnState *state = last(); state && state->fromHere && !state->ended && state->turn.message.isEmpty()
                                       && state->turn.traceEntries.isEmpty()) {
            if (!text.isEmpty())
                state->turn.text += (state->turn.text.isEmpty() ? QString() : QStringLiteral("\n")) + text;
            markDirty();
            return;
        }
    }
    QJsonObject line{{"uuid", uuid}, {"timestamp", QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs)}};
    startTurn(line, text);
    last()->fromHere = true;
}

void ClaudeConversation::startTurn(const QJsonObject &line, const QString &text) {
    TurnState state;
    state.turn.id = str(line.value("uuid"));
    if (state.turn.id.isEmpty())
        state.turn.id = QStringLiteral("claude-turn-%1").arg(++m_anonymous);
    state.turn.route = "claude";
    state.turn.status = "done";
    state.turn.text = text;
    state.turn.createdAt = str(line.value("timestamp"));
    state.startedMs = millis(state.turn.createdAt);
    state.lastMs = state.startedMs;
    m_turns << state;
    markDirty();
}

void ClaudeConversation::applyUser(const QJsonObject &line) {
    const qint64 at = millis(str(line.value("timestamp")));
    const QJsonValue content = line.value("message").toObject().value("content");
    if (content.isArray()) {
        bool results = false;
        for (const QJsonValue &value : content.toArray()) {
            const QJsonObject block = value.toObject();
            if (str(block.value("type")) == "tool_result") {
                results = true;
                applyToolResult(block, line, at);
            }
        }
        if (results) {
            touch(at);
            return;
        }
    }
    const QString text = ClaudeTranscript::promptTextFull(line);
    if (text.isEmpty()) {
        // The output of a local command (`/compact`'s "Compacted ...").
        const QString raw = content.isString() ? content.toString() : QString();
        if (raw.startsWith("<local-command-stdout>") && last() && last()->turn.message.isEmpty() && !line.value("isMeta").toBool()) {
            last()->turn.message = localOutput(raw);
            markDirty();
        }
        return;
    }
    if (text.startsWith("[Request interrupted by user")) {
        if (TurnState *state = last()) {
            state->turn.status = "interrupted";
            state->ended = true;
            markDirty();
        }
        return;
    }
    startTurn(line, text);
}

void ClaudeConversation::addText(const QString &text) {
    TurnState *state = last();
    if (!state) {
        startTurn({}, {});
        state = last();
    }
    if (text.trimmed().isEmpty())
        return;
    state->turn.message = state->turn.message.isEmpty() ? text : state->turn.message + "\n\n" + text;
}

// Text said before a tool call is narration, not the answer: it becomes a
// "message" entry and the answer starts again after the call.
void ClaudeConversation::flushNarration() {
    TurnState *state = last();
    if (!state || state->turn.message.trimmed().isEmpty())
        return;
    TraceEntry entry;
    entry.id = QStringLiteral("say-%1").arg(state->turn.traceEntries.size());
    entry.kind = "message";
    entry.status = "done";
    entry.summary = firstLine(state->turn.message);
    entry.sections << TraceSection{"say", clip(state->turn.message), false, false};
    state->turn.traceEntries << entry;
    state->turn.message.clear();
}

void ClaudeConversation::addEntry(const TraceEntry &entry, const ToolState &tool) {
    TurnState *state = last();
    if (!state) {
        startTurn({}, {});
        state = last();
    }
    flushNarration();
    m_positions.insert(entry.id, Position{int(m_turns.size()) - 1, int(state->turn.traceEntries.size())});
    m_tools.insert(entry.id, tool);
    state->turn.traceEntries << entry;
}

void ClaudeConversation::applyAssistant(const QJsonObject &line) {
    const QJsonObject message = line.value("message").toObject();
    const qint64 at = millis(str(line.value("timestamp")));
    const QJsonValue content = message.value("content");
    const QString model = str(message.value("model"));
    m_partial.clear(); // the block being streamed is here whole
    applyUsage(message);
    // Not the user's prompt of a turn that was never recorded: make a turn for it.
    if (!last())
        startTurn({}, {});
    touch(at);
    if (!model.isEmpty() && model != "<synthetic>")
        last()->turn.answeredBy = AnsweredBy{"anthropic", model};
    const QString error = str(line.value("error"));
    if (line.value("isApiErrorMessage").toBool() || line.value("is_api_error_message").toBool() || !error.isEmpty()) {
        last()->turn.status = "failed";
        last()->turn.errorCode = error.isEmpty() ? QStringLiteral("error") : error;
        last()->ended = true;
    }
    if (content.isString()) {
        addText(content.toString());
        markDirty();
        return;
    }
    for (const QJsonValue &value : content.toArray()) {
        const QJsonObject block = value.toObject();
        const QString kind = str(block.value("type"));
        if (kind == "text") {
            addText(str(block.value("text")));
        } else if (kind == "thinking") {
            const QString thought = str(block.value("thinking"));
            if (thought.trimmed().isEmpty())
                continue;
            flushNarration();
            TraceEntry entry;
            entry.id = QStringLiteral("think-%1").arg(last()->turn.traceEntries.size());
            entry.kind = "thought";
            entry.status = "done";
            entry.summary = firstLine(thought);
            entry.sections << TraceSection{"thought", clip(thought), false, false};
            last()->turn.traceEntries << entry;
        } else if (kind == "tool_use") {
            const QString id = str(block.value("id"));
            const QString name = str(block.value("name"));
            if (id.isEmpty() || name.isEmpty() || m_positions.contains(id))
                continue;
            const QJsonObject input = block.value("input").toObject();
            ToolState tool;
            tool.startedMs = at;
            tool.name = name;
            tool.input = input;
            tool.background = input.value("run_in_background").toBool();
            addEntry(entryFor(id, name, input, m_cwd), tool);
        }
    }
    markDirty();
}

void ClaudeConversation::applyToolResult(const QJsonObject &block, const QJsonObject &line, qint64 atMs) {
    const QString id = str(block.value("tool_use_id"));
    const auto where = m_positions.constFind(id);
    if (where == m_positions.cend())
        return;
    TraceEntry &entry = m_turns[where->turn].turn.traceEntries[where->entry];
    ToolState &tool = m_tools[id];
    tool.resultSeen = true;
    const bool failed = block.value("is_error").toBool();
    const QJsonValue structuredValue = line.contains("toolUseResult") ? line.value("toolUseResult") : line.value("tool_use_result");
    const QJsonObject structured = structuredValue.toObject();
    const QString text = resultText(block.value("content"));
    entry.status = failed ? "failed" : "done";
    if (tool.startedMs > 0 && atMs >= tool.startedMs)
        entry.durationMs = atMs - tool.startedMs;

    if (failed) {
        entry.sections << TraceSection{"error", clip(text), false, false};
    } else if (isAgentTool(tool.name)) {
        tool.asyncLaunched = structured.value("isAsync").toBool() || str(structured.value("status")) == "async_launched";
        if (structured.value("status").toString() == "failed")
            entry.status = "failed";
        if (!tool.asyncLaunched) {
            const QString report = resultText(structured.contains("content") ? structured.value("content") : block.value("content"));
            entry.sections << TraceSection{"report", clip(report), false, false};
        }
        if (structured.contains("totalDurationMs"))
            entry.durationMs = qint64(structured.value("totalDurationMs").toDouble());
    } else if (isEditTool(tool.name)) {
        QString diff = diffFromPatch(structured.value("structuredPatch").toArray());
        if (diff.isEmpty()) {
            if (tool.name == "Write")
                diff = prefixed(str(tool.input.value("content")), '+');
            else if (tool.name == "Edit")
                diff = diffFromStrings(str(tool.input.value("old_string")), str(tool.input.value("new_string")));
            else if (tool.name == "MultiEdit")
                for (const QJsonValue &edit : tool.input.value("edits").toArray()) {
                    const QJsonObject item = edit.toObject();
                    const QString part = diffFromStrings(str(item.value("old_string")), str(item.value("new_string")));
                    diff += (diff.isEmpty() || part.isEmpty() ? QString() : QStringLiteral("\n")) + part;
                }
        }
        if (!diff.isEmpty())
            entry.sections << TraceSection{"diff", clip(diff), false, true};
    } else if (!text.trimmed().isEmpty()) {
        entry.sections << TraceSection{tool.name == "Bash" ? "output" : "result", clip(text), tool.name == "Bash", false};
    }
    markDirty();
}

void ClaudeConversation::applySystem(const QJsonObject &line) {
    const QString subtype = str(line.value("subtype"));
    TurnState *state = last();
    if (subtype == "turn_duration" && state && line.value("durationMs").isDouble()) {
        state->turn.traceDurationMs = qint64(line.value("durationMs").toDouble());
        state->hasDuration = true;
        state->ended = true;
        markDirty();
    } else if (subtype == "local_command" && state && state->turn.message.isEmpty()) {
        state->turn.message = localOutput(str(line.value("content")));
        markDirty();
    } else if (subtype == "task_notification") {
        // A background subagent ended (live stream). The follower's files say the same while a
        // transcript is being followed; with the live process in charge this is the only word.
        const QString id = str(line.value("tool_use_id"));
        const QString status = str(line.value("status"));
        if (!id.isEmpty() && (status == "completed" || status == "failed" || status == "stopped")) {
            Subagent known = m_subagents.value(id);
            known.toolUseId = id;
            known.background = true;
            known.finished = true;
            known.failed = status == "failed";
            m_subagents.insert(id, known);
            markDirty();
        }
    } else if (subtype == "compact_boundary" && state) {
        flushNarration();
        TraceEntry entry;
        entry.id = QStringLiteral("compact-%1").arg(state->turn.traceEntries.size());
        entry.kind = "routing";
        entry.label = "compact";
        entry.status = "done";
        state->turn.traceEntries << entry;
        markDirty();
    }
}

void ClaudeConversation::endTurn(bool failed, const QString &errorCode, qint64 durationMs) {
    TurnEnd end;
    end.failed = failed;
    end.errorCode = errorCode;
    end.durationMs = durationMs;
    endTurn(end);
}

void ClaudeConversation::endTurn(const TurnEnd &end) {
    TurnState *state = last();
    if (!state)
        return;
    state->ended = true;
    m_partial.clear();
    if (end.failed) {
        state->turn.status = "failed";
        state->turn.errorCode = end.errorCode.isEmpty() ? QStringLiteral("error") : end.errorCode;
    } else if (end.interrupted) {
        state->turn.status = "interrupted";
    }
    if (end.durationMs >= 0) {
        state->turn.traceDurationMs = end.durationMs;
        state->hasDuration = true;
    }
    if (!end.usage.isEmpty())
        state->usage = end.usage;
    markDirty();
}

QVariantMap ClaudeConversation::usageOf(const QString &turnId) const {
    for (const TurnState &state : m_turns)
        if (state.turn.id == turnId)
            return state.usage;
    return {};
}

// ---- A program that is not Claude Code (ADR 0089) ----

void ClaudeConversation::streamAnswer(const QString &delta) {
    if (delta.isEmpty())
        return;
    m_partial += delta;
    markDirty();
}

void ClaudeConversation::sealAnswer() {
    if (m_partial.isEmpty())
        return;
    const QString text = m_partial;
    m_partial.clear();
    addText(text);
    markDirty();
}

void ClaudeConversation::addThought(const QString &text) {
    if (text.trimmed().isEmpty())
        return;
    sealAnswer();
    TurnState *state = last();
    if (!state) {
        startTurn({}, {});
        state = last();
    }
    flushNarration();
    TraceEntry entry;
    entry.id = QStringLiteral("think-%1").arg(state->turn.traceEntries.size());
    entry.kind = "thought";
    entry.status = "done";
    entry.summary = firstLine(text);
    entry.sections << TraceSection{"thought", clip(text), false, false};
    state->turn.traceEntries << entry;
    markDirty();
}

void ClaudeConversation::startTool(const TraceEntry &entry) {
    if (entry.id.isEmpty() || m_positions.contains(entry.id))
        return;
    sealAnswer();
    ToolState tool;
    tool.startedMs = QDateTime::currentMSecsSinceEpoch();
    tool.name = entry.label;
    addEntry(entry, tool);
    markDirty();
}

void ClaudeConversation::finishTool(const QString &id, bool failed, const QList<TraceSection> &sections) {
    const auto where = m_positions.constFind(id);
    if (where == m_positions.cend())
        return;
    TraceEntry &entry = m_turns[where->turn].turn.traceEntries[where->entry];
    ToolState &tool = m_tools[id];
    tool.resultSeen = true;
    entry.status = failed ? "failed" : "done";
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (tool.startedMs > 0 && now >= tool.startedMs)
        entry.durationMs = now - tool.startedMs;
    for (const TraceSection &section : sections) {
        const bool again = section.diff && std::any_of(entry.sections.cbegin(), entry.sections.cend(), [](const TraceSection &s) { return s.diff; });
        if (!again)
            entry.sections << section;
    }
    markDirty();
}

void ClaudeConversation::refreshTool(const TraceEntry &fresh) {
    const auto where = m_positions.constFind(fresh.id);
    if (where == m_positions.cend() || m_tools.value(fresh.id).resultSeen)
        return;
    TraceEntry &entry = m_turns[where->turn].turn.traceEntries[where->entry];
    if (entry.summary == fresh.summary && entry.sections.size() == fresh.sections.size())
        return;
    entry.summary = fresh.summary;
    entry.sections = fresh.sections;
    markDirty();
}

void ClaudeConversation::setAnsweredBy(const QString &provider, const QString &model) {
    if (TurnState *state = last(); state && !model.isEmpty()) {
        state->turn.answeredBy = AnsweredBy{provider, model};
        markDirty();
    }
}

void ClaudeConversation::failLastTurn(const QString &code) {
    TurnState *state = last();
    if (!state)
        return;
    sealAnswer();
    state->turn.status = "failed";
    state->turn.errorCode = code.isEmpty() ? QStringLiteral("error") : code;
    state->ended = true;
    markDirty();
}

// ---- What the chat reads ----

QList<Turn> ClaudeConversation::turns() const {
    QList<Turn> out;
    for (int i = 0; i < m_turns.size(); ++i) {
        const TurnState &state = m_turns[i];
        Turn turn = state.turn;
        const bool front = i == m_turns.size() - 1;
        const bool working = front && m_running;
        for (TraceEntry &entry : turn.traceEntries) {
            const ToolState tool = m_tools.value(entry.id);
            if (entry.kind == "agent") {
                const auto known = m_subagents.constFind(entry.id);
                const bool background = tool.background || tool.asyncLaunched || (known != m_subagents.cend() && known->background);
                if (known != m_subagents.cend()) {
                    if (!known->agentType.isEmpty())
                        entry.label = known->agentType;
                    if (!known->description.isEmpty())
                        entry.summary = known->description;
                    entry.source = known->model;
                }
                if (background && entry.status != "failed" && (tool.resultSeen || known != m_subagents.cend()))
                    entry.status = known != m_subagents.cend() && known->finished ? (known->failed ? "failed" : "done") : (working || (known != m_subagents.cend() && !known->finished) ? "running" : "pending");
            }
            if (entry.status == "pending" && working)
                entry.status = "running";
        }
        const bool over = state.ended || !front;
        if (!state.hasDuration)
            turn.traceDurationMs = !working && over && state.lastMs > state.startedMs ? state.lastMs - state.startedMs : -1;
        if (working && turn.status == "done")
            turn.status = "running";
        // What the live process is streaming in is the end of the answer.
        if (front && working && !m_partial.isEmpty())
            turn.message = turn.message.isEmpty() ? m_partial : turn.message + "\n\n" + m_partial;
        turn.traceStatus = turn.status == "running" ? "running" : "done";
        // The turn ended in the file but a tool never answered (the process
        // died): its entry stays "pending", muted, not pulsing.
        out << turn;
    }
    return out;
}

#pragma once

#include <QByteArray>
#include <QJsonObject>
#include <QString>

// What the session list needs from one Claude Code transcript
// (`<data>/projects/<slug>/<sessionId>.jsonl`, append-only, one JSON object per
// line), read from the two ends of the file instead of all of it: they reach
// 50 MB and the list reads hundreds. Read only, tolerant: a line that is not
// JSON, a type or a field it does not know is skipped without a word (the
// format is Claude Code's own and changes between versions). The rules are in
// .agents/local/claude-code/files.md, section 1.
namespace ClaudeTranscript {

// The title lines sit among the last lines of a file in practice (they are
// repeated), so the tail window finds them; the first prompt sits at a median
// of 10 KB but up to megabytes down, so the head scan goes forward in chunks.
constexpr qint64 kTailBytes = 64 * 1024;
constexpr qint64 kHeadLimitBytes = 8 * 1024 * 1024;

struct Tail {
    QString title;      // last custom-title, else agent-name, else ai-title (or a legacy summary)
    QString lastPrompt; // last `last-prompt` line
    QString cwd;        // `cwd` of the last line that has one: where the session is now
    QString branch;     // `gitBranch` of the last line that has one; "HEAD" and empty mean none
    bool hasBranch = false; // a line with a gitBranch was seen (so an empty branch is an answer)
};

struct Head {
    QString firstPrompt; // the first message a person typed, one line, cut
    QString cwd;         // `cwd` of the first line that has one
    bool found = false;  // the first prompt was found (a file without one yet may grow one)
};

// Reads only the last kTailBytes. The first line of that window and a last
// line with no newline yet (a live append) are dropped.
Tail readTail(const QString &path);
// Reads forward until the first real prompt, at most kHeadLimitBytes.
Head readHead(const QString &path);

// The pieces, for tests and for the live reader of a later ticket.
Tail parseTail(const QByteArray &window, bool dropFirstLine);
// A prompt line's text as the list shows it: a message as typed, a slash
// command as `/name args`; empty for lines a person did not type (tool
// results, hook and harness context, command output, summaries).
QString promptText(const QByteArray &line);
// The same for a parsed line, whole (no cut to one line): what the chat shows
// as the user's message.
QString promptTextFull(const QJsonObject &line);

} // namespace ClaudeTranscript

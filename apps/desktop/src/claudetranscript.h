#pragma once

#include <QJsonObject>
#include <QString>

// What the app reads of one Claude Code transcript
// (`<data>/projects/<slug>/<sessionId>.jsonl`, append-only, one JSON object per
// line) outside the conversation itself. Read only, tolerant: a line that is not
// JSON, a type or a field it does not know is skipped without a word (the
// format is Claude Code's own and changes between versions). The rules are in
// .agents/local/claude-code/files.md, section 1.
namespace ClaudeTranscript {

// Only the end of the file is read: transcripts reach 50 MB.
constexpr qint64 kTailBytes = 64 * 1024;

struct Place {
    QString cwd;    // `cwd` of the last line that has one: where the session is now
    QString branch; // `gitBranch` of the last line that has one; "HEAD" and empty mean none
};

// Reads only the last kTailBytes. The first line of that window and a last
// line with no newline yet (a live append) are dropped.
Place readPlace(const QString &path);

// What a person typed in a prompt line, whole (a slash command as `/name args`);
// empty for lines a person did not type (tool results, hook and harness context,
// command output, summaries). It is what the chat shows as the user's message.
QString promptTextFull(const QJsonObject &line);

} // namespace ClaudeTranscript

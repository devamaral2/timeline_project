#pragma once

#include <QByteArray>
#include <QFileSystemWatcher>
#include <QObject>
#include <QString>
#include <QTimer>

#include "claudeconversation.h"

// Keeps a ClaudeConversation in step with the transcript of a Claude Code
// Session (`<data>/projects/<slug>/<id>.jsonl`) that another process may be
// writing: it reads what is on disk, then only what is appended, and feeds the
// lines to the conversation. Read only; it never writes the file or the folder.
//
// - The first read is cut in slices of kSliceBytes with an event-loop turn
//   between them (a transcript reaches 50 MB), committing after each slice, so
//   the window never stalls and the turns appear as they are read.
// - Only whole lines are parsed: an offset marks the end of the last complete
//   line, so a line still being written is read when its newline arrives.
// - A file that shrinks was replaced: the conversation is reset and read again.
// - Harness lines (api-request blobs, attachments, queue operations, ...) are
//   skipped on a byte check before any JSON parse.
// - No timer asks again: it follows the file, its folders (so a file or a
//   folder that does not exist yet is picked up) and the subagent files
//   (`<transcript minus .jsonl>/subagents/agent-*.meta.json`, whose `finished`
//   flag says whether a background subagent ended) through file events, with a
//   short single-shot delay that coalesces a burst.
class ClaudeTranscriptFollower : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool loaded READ loaded NOTIFY loadedChanged)

public:
    static constexpr qint64 kSliceBytes = 4 * 1024 * 1024;
    // A line longer than this is a blob and is never parsed.
    static constexpr qint64 kMaxLineBytes = 2 * 1024 * 1024;

    ClaudeTranscriptFollower(const QString &path, ClaudeConversation *conversation, QObject *parent = nullptr);

    QString path() const { return m_path; }
    // The first read reached the end of the file (or the file is not there yet).
    bool loaded() const { return m_loaded; }
    // Reads now what the events have not told yet (the events do it by themselves).
    void refresh();

signals:
    void loadedChanged();

private:
    void schedule();
    void step();
    bool readSlice();
    void consume(const QByteArray &complete);
    void readSubagents();
    void syncWatches();

    QString m_path;
    ClaudeConversation *m_conversation;
    QFileSystemWatcher m_watcher;
    QTimer m_delay;
    QTimer m_sizeCheck; // catches a write the watcher did not report
    qint64 m_offset = 0;
    qint64 m_seenSize = 0; // of the file at the last read
    bool m_loaded = false;
    bool m_more = false; // a slice left bytes behind: read the next on the next turn
};

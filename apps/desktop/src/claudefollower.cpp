#include "claudefollower.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>

namespace {

// Lines that are never conversation (see files.md section 1): a substring
// check is enough because an unescaped `"type":"x"` can only be structure.
bool isHarnessLine(const QByteArray &line) {
    static const QList<QByteArray> markers = {
        "\"type\":\"api-request", "\"type\":\"data-flow-records\"", "\"type\":\"session-owner\"", "\"type\":\"attachment\"",
        "\"type\":\"queue-operation\"", "\"type\":\"file-history", "\"type\":\"atis-latch\"", "\"type\":\"artifact-"};
    for (const QByteArray &marker : markers)
        if (line.contains(marker))
            return true;
    return false;
}

} // namespace

ClaudeTranscriptFollower::ClaudeTranscriptFollower(const QString &path, ClaudeConversation *conversation, QObject *parent)
    : QObject(parent), m_path(path), m_conversation(conversation) {
    m_delay.setSingleShot(true);
    m_delay.setInterval(60);
    connect(&m_delay, &QTimer::timeout, this, &ClaudeTranscriptFollower::step);
    connect(&m_watcher, &QFileSystemWatcher::fileChanged, this, [this] { schedule(); });
    connect(&m_watcher, &QFileSystemWatcher::directoryChanged, this, [this] { schedule(); });
    // Out of inotify instances (128 per user), QFileSystemWatcher polls the
    // modification time and misses a write made in the same clock tick as the
    // last one it saw. The size tells.
    m_sizeCheck.setInterval(1000);
    connect(&m_sizeCheck, &QTimer::timeout, this, [this] {
        if (QFileInfo(m_path).size() != m_seenSize)
            schedule();
    });
    m_sizeCheck.start();
    // The first slice is read on the first turn of the event loop, not here.
    m_more = true;
    QTimer::singleShot(0, this, &ClaudeTranscriptFollower::step);
    syncWatches();
}

void ClaudeTranscriptFollower::refresh() {
    step();
}

void ClaudeTranscriptFollower::schedule() {
    if (!m_delay.isActive())
        m_delay.start();
}

void ClaudeTranscriptFollower::step() {
    if (!m_conversation)
        return;
    m_delay.stop();
    m_more = readSlice();
    readSubagents();
    m_conversation->commit();
    syncWatches();
    if (m_more) {
        QTimer::singleShot(0, this, &ClaudeTranscriptFollower::step);
        return;
    }
    if (!m_loaded) {
        m_loaded = true;
        emit loadedChanged();
    }
}

// Reads at most one slice from the offset. True when there is more to read.
bool ClaudeTranscriptFollower::readSlice() {
    QFile file(m_path);
    if (!file.exists()) {
        m_seenSize = 0;
        if (m_offset > 0) {
            m_conversation->reset();
            m_offset = 0;
        }
        return false;
    }
    if (!file.open(QIODevice::ReadOnly))
        return false;
    const qint64 size = file.size();
    m_seenSize = size;
    if (size < m_offset) { // replaced by a shorter file
        m_conversation->reset();
        m_offset = 0;
    }
    if (size == m_offset || !file.seek(m_offset))
        return false;
    const QByteArray chunk = file.read(kSliceBytes);
    const qsizetype lastNewline = chunk.lastIndexOf('\n');
    if (lastNewline < 0) {
        // No line ended in this slice: a blob that never ends is let go, a line
        // still being written waits for its newline.
        if (chunk.size() >= kMaxLineBytes) {
            m_offset += chunk.size();
            return m_offset < size;
        }
        return false;
    }
    consume(chunk.left(lastNewline + 1));
    m_offset += lastNewline + 1;
    return m_offset < size;
}

void ClaudeTranscriptFollower::consume(const QByteArray &complete) {
    qsizetype from = 0;
    while (from < complete.size()) {
        qsizetype end = complete.indexOf('\n', from);
        if (end < 0)
            end = complete.size();
        const QByteArray line = QByteArray::fromRawData(complete.constData() + from, end - from);
        from = end + 1;
        if (line.isEmpty() || line.size() > kMaxLineBytes || isHarnessLine(line))
            continue;
        QJsonParseError error;
        const QJsonDocument document = QJsonDocument::fromJson(line, &error);
        if (error.error == QJsonParseError::NoError && document.isObject())
            m_conversation->applyLine(document.object());
    }
}

void ClaudeTranscriptFollower::readSubagents() {
    QString base = m_path;
    if (base.endsWith(".jsonl"))
        base.chop(6);
    QList<ClaudeConversation::Subagent> list;
    const QDir directory(base + "/subagents");
    for (const QFileInfo &info : directory.entryInfoList({"agent-*.meta.json"}, QDir::Files)) {
        QFile file(info.absoluteFilePath());
        if (!file.open(QIODevice::ReadOnly))
            continue;
        const QJsonObject meta = QJsonDocument::fromJson(file.readAll()).object();
        ClaudeConversation::Subagent subagent;
        subagent.toolUseId = meta.value("toolUseId").toString();
        subagent.agentType = meta.value("agentType").toString();
        subagent.description = meta.value("description").toString();
        subagent.model = meta.value("model").toString();
        subagent.background = meta.value("requestShape").toString() == "background";
        subagent.finished = meta.value("finished").toBool();
        list << subagent;
    }
    m_conversation->setSubagents(list);
}

// What to watch: the file when it exists; the folders above it up to the first
// that exists (a file or folder created later raises their event); the
// subagent folder and files when there are some. A rename over a file or a
// delete drops its watch, so this runs after every read.
void ClaudeTranscriptFollower::syncWatches() {
    QStringList wanted;
    if (QFileInfo::exists(m_path))
        wanted << m_path;
    QString nearest = QFileInfo(m_path).absolutePath();
    while (!QFileInfo(nearest).isDir() && nearest.size() > 1)
        nearest = QFileInfo(nearest).absolutePath();
    wanted << nearest;
    QString base = m_path;
    if (base.endsWith(".jsonl"))
        base.chop(6);
    if (QFileInfo(base).isDir())
        wanted << base;
    const QString subagents = base + "/subagents";
    if (QFileInfo(subagents).isDir()) {
        wanted << subagents;
        const QDir directory(subagents);
        for (const QFileInfo &info : directory.entryInfoList({"agent-*.meta.json"}, QDir::Files))
            wanted << info.absoluteFilePath();
    }
    const QStringList have = m_watcher.files() + m_watcher.directories();
    QStringList stale;
    for (const QString &path : have)
        if (!wanted.contains(path))
            stale << path;
    if (!stale.isEmpty())
        m_watcher.removePaths(stale);
    QStringList add;
    for (const QString &path : wanted)
        if (!have.contains(path))
            add << path;
    if (!add.isEmpty())
        m_watcher.addPaths(add);
}

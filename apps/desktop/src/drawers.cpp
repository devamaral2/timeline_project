#include "drawers.h"

#include <QDateTime>
#include <QStringList>
#include <algorithm>
#include <limits>

namespace Drawers {

namespace {

const QStringList kInProgress{"preparing", "queued", "starting", "running", "awaiting_transcription"};

Drawer situationDrawer(const QString &situation) {
    if (situation == "reserved")
        return Drawer::Reserved;
    if (situation == "routines")
        return Drawer::Routines;
    if (situation == "finished")
        return Drawer::Finished;
    return Drawer::Review; // where every thread is born
}

qint64 startOf(const ThreadItem &thread) {
    const QDateTime when = QDateTime::fromString(thread.startedAt, Qt::ISODateWithMs);
    return when.isValid() ? when.toMSecsSinceEpoch() : std::numeric_limits<qint64>::min();
}

} // namespace

bool isInProgressAgentStatus(const QString &status) {
    return kInProgress.contains(status);
}

Drawer drawerOf(const ThreadItem &thread) {
    return isInProgressAgentStatus(thread.status) ? Drawer::Execution : situationDrawer(thread.situation);
}

QList<ThreadItem> executionRunsOf(const QList<ThreadItem> &threads) {
    QList<ThreadItem> runs;
    for (const ThreadItem &thread : threads)
        if (isInProgressAgentStatus(thread.status))
            runs << thread;
    std::stable_sort(runs.begin(), runs.end(), [](const ThreadItem &a, const ThreadItem &b) {
        const qint64 left = startOf(a), right = startOf(b);
        return left != right ? left > right : a.id > b.id;
    });
    return runs;
}

int shownRowCount(bool expanded, int total) {
    return expanded ? total : std::min(total, 1);
}

} // namespace Drawers

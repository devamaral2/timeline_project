#include "drawers.h"

#include <QDateTime>
#include <QStringList>
#include <algorithm>
#include <limits>

namespace Drawers {

namespace {

const QStringList kOpen{"preparing", "queued", "starting", "running", "waiting", "awaiting_transcription"};
const QStringList kInProgress{"preparing", "queued", "starting", "running", "awaiting_transcription"};
const QStringList kFinal{"completed", "interrupted", "failed", "cancelled", "rolled_back"};

Drawer situationDrawer(const QString &situation) {
    if (situation == "to_review")
        return Drawer::Now;
    if (situation == "bookmarked")
        return Drawer::Later;
    return Drawer::Ended; // reviewed, or none
}

qint64 startOf(const TaskItem &task) {
    const QDateTime when = QDateTime::fromString(task.startedAt, Qt::ISODateWithMs);
    return when.isValid() ? when.toMSecsSinceEpoch() : std::numeric_limits<qint64>::min();
}

} // namespace

QString key(Drawer drawer) {
    switch (drawer) {
    case Drawer::Now:
        return "now";
    case Drawer::Later:
        return "later";
    case Drawer::Ended:
        return "ended";
    case Drawer::Execution:
        return "execution";
    case Drawer::None:
        break;
    }
    return "none";
}

bool isOpenAgentStatus(const QString &status) {
    return kOpen.contains(status);
}

bool isInProgressAgentStatus(const QString &status) {
    return kInProgress.contains(status);
}

bool isFinalAgentStatus(const QString &status) {
    return kFinal.contains(status);
}

bool isExecutionRun(const TaskItem &task) {
    return isInProgressAgentStatus(task.status);
}

Drawer drawerOf(const TaskItem &task) {
    if (task.status.isEmpty())
        return Drawer::None;
    if (isInProgressAgentStatus(task.status))
        return Drawer::Execution;
    if (isOpenAgentStatus(task.status))
        return Drawer::Now;
    return situationDrawer(task.situation);
}

QList<TaskItem> executionRunsOf(const QList<TaskItem> &tasks) {
    QList<TaskItem> runs;
    for (const TaskItem &task : tasks)
        if (isExecutionRun(task))
            runs << task;
    std::stable_sort(runs.begin(), runs.end(), [](const TaskItem &a, const TaskItem &b) {
        const qint64 left = startOf(a), right = startOf(b);
        return left != right ? left > right : a.id > b.id;
    });
    return runs;
}

int shownRowCount(bool expanded, int total) {
    return expanded ? total : std::min(total, 1);
}

} // namespace Drawers

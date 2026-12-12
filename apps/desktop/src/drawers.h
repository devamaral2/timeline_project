#pragma once

#include <QList>
#include <QString>

#include "domain.h"

// Which drawer a request (a chat of the left bar) belongs to, from its status and Situation (ADRs 0023 and 0026;
// the status groups of packages/contracts/src/agent/request-status-groups.ts; the desktop also keeps its own
// "preparing" for a chat whose process is still starting, and tolerates the older statuses a server may still send).
// Pure functions, no network.
namespace Drawers {

// The list drawers in screen order, plus the execution drawer that sits outside
// the list. The desktop list draws Now (no header), Later and Ended.
enum class Drawer { None, Now, Later, Ended, Execution };

QString key(Drawer drawer); // "none" "now" "later" "ended" "execution"

// The status groups (request-status-groups.ts).
bool isOpenAgentStatus(const QString &status);       // preparing queued starting running waiting awaiting_transcription
bool isInProgressAgentStatus(const QString &status); // the same without waiting
bool isFinalAgentStatus(const QString &status);      // completed interrupted failed cancelled rolled_back

// Whether the request is a run in progress, for the execution drawer.
bool isExecutionRun(const TaskItem &task);

// drawerOf(card): no status -> None; in progress -> Execution, waiting -> Now,
// final -> by situation (none -> Ended).
Drawer drawerOf(const TaskItem &task);

// The execution runs, newest start first (no start sorts last), id descending on a tie.
QList<TaskItem> executionRunsOf(const QList<TaskItem> &tasks);

// How many execution rows show: one when collapsed, all when expanded.
int shownRowCount(bool expanded, int total);

} // namespace Drawers

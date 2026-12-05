#pragma once

#include <QList>
#include <QString>

#include "domain.h"

// Which drawer a task belongs to, ported one to one from the web's
// apps/web/src/lib/tasks/task-drawers.ts, execution-runs.ts and
// packages/contracts/src/tasks/agent-status-groups.ts (ADRs 0023 and 0026).
// Pure functions, no network.
namespace Drawers {

// The list drawers in screen order, plus the execution drawer that sits outside
// the list. The desktop list draws Now (no header), Later and Ended; Continuous
// ("Contínuas", scheduled runs) is classified but not drawn.
enum class Drawer { None, Now, Continuous, Later, Ended, Execution };

QString key(Drawer drawer); // "none" "now" "continuous" "later" "ended" "execution"

// The agent status groups (agent-status-groups.ts).
bool isOpenAgentStatus(const QString &status);       // preparing queued starting running waiting awaiting_transcription
bool isInProgressAgentStatus(const QString &status); // the same without waiting
bool isFinalAgentStatus(const QString &status);      // completed interrupted failed cancelled rolled_back

// Kinds the execution drawer never shows (step, cron).
bool isExecutionRun(const TaskItem &task);

// drawerOf(card): no status -> None; agent: cron -> Continuous, in progress ->
// Execution, waiting -> Now, final -> by situation (none -> Ended); human:
// long running and not closed -> Continuous, else by status.
Drawer drawerOf(const TaskItem &task);

// The execution runs, newest start first (no start sorts last), id descending on a tie.
QList<TaskItem> executionRunsOf(const QList<TaskItem> &tasks);

// How many execution rows show: one when collapsed, all when expanded.
int shownRowCount(bool expanded, int total);

} // namespace Drawers

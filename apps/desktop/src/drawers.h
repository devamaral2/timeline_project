#pragma once

#include <QList>
#include <QString>

#include "domain.h"

// Which drawer a thread of the left bar belongs to, from its status and situation (ADRs 0023 and 0045; the status
// groups of packages/contracts/src/agent/request-status-groups.ts; the desktop also keeps its own "preparing" for a
// chat whose process is still starting).
// Pure functions, no network.
namespace Drawers {

// The drawers of the Threads list in screen order, plus the execution drawer that sits outside the list. The list
// draws Review with no header, on top.
enum class Drawer { Review, Reserved, Routines, Finished, Execution };

// The run is going on by itself: preparing queued starting running awaiting_transcription, and not waiting, which stops
// until the person answers.
bool isInProgressAgentStatus(const QString &status);

// drawerOf(thread): in progress -> Execution, anything else -> by situation.
Drawer drawerOf(const ThreadItem &thread);

// The threads with a run in progress, newest start first (no start sorts last), id descending on a tie.
QList<ThreadItem> executionRunsOf(const QList<ThreadItem> &threads);

// How many execution rows show: one when collapsed, all when expanded.
int shownRowCount(bool expanded, int total);

} // namespace Drawers

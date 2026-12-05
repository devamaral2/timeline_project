#pragma once

#include <QList>
#include <QString>
#include <QVariantList>

#include "domain.h"

// The small buttons under an answer. The API has no "references", so they are
// derived from a turn: each artifact it created or changed (opens that
// artifact), and the tools its trace shows it used (opens that panel). Worktree
// and Browser come from trace evidence only: a command touching the worktree,
// a deploy or the dev servers, a local preview URL in a tool's output. Words
// in the user's message or the answer never count.
struct ChatRef {
    enum Kind { Artifact, Tool };
    Kind kind = Tool;
    // For an artifact: its id and name. For a tool: the Workspace tool name
    // ("artifacts", "terminal", "files", "worktree", "browser").
    QString tool;
    QString id;
    QString name;

    QVariantMap toVariant() const;
};

namespace ChatRefs {

// In this order: each artifact, then terminal, files, worktree, browser, and
// the artifacts panel when the answer only mentions artifacts. One button per
// artifact id and per tool.
QList<ChatRef> of(const Turn &turn);

} // namespace ChatRefs

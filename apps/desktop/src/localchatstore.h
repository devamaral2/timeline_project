#pragma once

#include <QList>
#include <QString>

// The history of a chat with a model of this computer, kept on this computer (ADR 0091). The API gets each turn redacted and cut to its
// ceilings, so it cannot give the conversation back whole; the model needs what was said, word for word, to go on, so the app keeps it:
// one JSON file for each session in a folder of its own under `$XDG_DATA_HOME/candeia/local-chats`, closed to the user alone (folder 0700,
// file 0600, `keepPrivate`). The text is NOT redacted here: it is what the person wrote and what the model answered, and it never leaves
// this computer from this file.
namespace LocalChatStore {

struct Turn {
    QString id;
    QString text;
    // What the model answered (the part shown when the turn was stopped).
    QString answer;
    // `completed`, `interrupted` (the person stopped it) or `failed`.
    QString status;
};

struct Chat {
    // The id of the model of the last turn (`LocalModel::id`).
    QString model;
    QList<Turn> turns;
};

// `$XDG_DATA_HOME/candeia/local-chats` (else `~/.local/share/candeia/local-chats`).
QString folder();
// The session ids this folder accepts: what a UUID is made of. Anything else is refused (no folder can be reached by an id).
bool validId(const QString &sessionId);
QString pathOf(const QString &sessionId);
bool exists(const QString &sessionId);
// Empty when there is none (or it does not read).
Chat load(const QString &sessionId);
// False when it could not be kept.
bool save(const QString &sessionId, const Chat &chat);
// Forgets the session's file.
void remove(const QString &sessionId);

} // namespace LocalChatStore

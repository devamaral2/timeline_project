#pragma once

#include <QString>

// What a message of the chat is before it is sent, by the rules of the web (`chat-mode-command.ts`, `use-chat-sending.ts` and
// `packages/contracts/src/youtube.ts`): a command, the link of a video, and the route it takes.
namespace ChatRules {

struct Command {
    QString kind;     // "" (not a command), "model" (`/modelo`, `/claude`, `/openai`, `/openrouter`), "leave" (`/app`) or "picker" (`/model`)
    QString provider; // of "model": the one the command chooses, empty to keep the current model
    QString text;     // of "model": the message after the command
};
Command parseCommand(const QString &text);

// The address of a message that is only the link of a YouTube video, else empty.
QString soleYouTubeLink(const QString &text);

// Whether the person is in model mode in a conversation: they entered it, left it with `/app`, or neither (the conversation decides).
enum class Mode { Follow, Model, App };

// The route of the next message, "steps" (POST /api/requests) or "model" (POST /api/requests/model). `conversationRoute` is empty in a
// new conversation; `provider` is the chosen model's: the Claude of the subscription runs only by the route of the model (ADR 0037).
QString routeOf(Mode mode, const QString &conversationRoute, const QString &provider);

} // namespace ChatRules

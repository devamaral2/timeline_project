#pragma once

#include "chat.h"
#include "fakeapiclient.h"
#include "sessionstore.h"

// `candeia --demo`: the app on a FakeApiClient filled with made-up data, signed
// in already, so it can be looked at without a server (and never touches one).
// Tickets append their own made-up data to seed().
namespace Demo {

// The address the demo "server" answers on; nothing listens there.
extern const char *const kUrl;

void seed(FakeApiClient &api, MemorySessionStore &store);

// Opens the demo conversations in the chat: the running one, then the finished
// one in front with its trace open.
void openConversations(Workspace &workspace, Chat &chat);

} // namespace Demo

#pragma once

// Ticket 272: the recorded stdout of `claude` (tests/fixtures/claude-stream/*.stdout.jsonl)
// and the fake executable that replays them (tests/fixtures/fake-claude).

#include <QString>
#include <QtTest>

#define CLAUDE_STREAM(name) QFINDTESTDATA("fixtures/claude-stream/" name ".stdout.jsonl")
#define FAKE_CLAUDE_EXECUTABLE() QFINDTESTDATA("fixtures/fake-claude")

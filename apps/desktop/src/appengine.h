#pragma once

#include <QQmlApplicationEngine>

// The engine the window runs in: main.cpp and the window tests load Main.qml into it.
//
// Its QML has no network. The texts on screen come from agents, and Qt fetches by itself the
// images a Markdown or HTML text names (also a text with no textFormat that looks like HTML), so
// an address written by an agent would tell its server about this computer. The guard is the
// engine's, so a new screen is covered without asking for it. What the app fetches on purpose
// does not pass here: the server is talked to by the C++ clients, and the embedded browser has
// Chromium's own stack. Only `data:` (the composer's thumbnails) is served.
class AppEngine : public QQmlApplicationEngine {
    Q_OBJECT

public:
    explicit AppEngine(QObject *parent = nullptr);
};

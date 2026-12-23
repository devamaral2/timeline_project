#pragma once

#include <QObject>
#include <QUrl>
#include <functional>

// The one way out of the window for a link written in a text (an answer, an artifact, a plan, a
// trace of Claude Code): http, https and mailto reach the system. Anything else is dropped: a file of
// this computer, a scheme that starts a program, an address without a scheme.
class Links : public QObject {
    Q_OBJECT

public:
    using Opener = std::function<bool(const QUrl &)>;

    explicit Links(QObject *parent = nullptr);

    // What opens an accepted link (default: QDesktopServices::openUrl), replaceable for tests.
    void setOpener(Opener opener) { m_opener = std::move(opener); }

    static bool allowed(const QUrl &url);
    // False when the link is refused or the system could not open it.
    Q_INVOKABLE bool open(const QString &link);

private:
    Opener m_opener;
};

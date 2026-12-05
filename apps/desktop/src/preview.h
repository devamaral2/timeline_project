#pragma once

#include <QObject>
#include <QString>
#include <QStringList>
#include <QUrl>
#include <functional>

#include "worktree.h"

// The preview address of the worktree in front, and what the Browser panel
// does with it: whether it answers (an async HTTP probe), copying the address
// and opening it in the system browser. The page itself is shown by a
// WebEngineView the panel loads only when embedAvailable (see decisions-266.md).
class Preview : public QObject {
    Q_OBJECT
    // The worktree's preview address, "" when it has none.
    Q_PROPERTY(QString url READ url NOTIFY urlChanged)
    // "none" (no address) | "checking" | "reachable" | "unreachable"
    Q_PROPERTY(QString state READ state NOTIFY stateChanged)
    // True when this process was started with Qt WebEngine (a real window, not
    // --demo, not offscreen): only then may the panel load BrowserWebView.qml.
    Q_PROPERTY(bool embedAvailable READ embedAvailable CONSTANT)

public:
    using Opener = std::function<bool(const QUrl &)>;
    using Copier = std::function<void(const QString &)>;

    explicit Preview(Worktree *worktree, QObject *parent = nullptr);

    // The probe (default: Worktree::networkProbe) and what opens an address
    // (default: QDesktopServices::openUrl), replaceable for tests and --demo.
    void setProbe(Worktree::Probe probe) { m_probe = std::move(probe); }
    void setOpener(Opener opener) { m_opener = std::move(opener); }
    // What puts text on the clipboard (default: QGuiApplication::clipboard()).
    void setCopier(Copier copier) { m_copier = std::move(copier); }

    // Whether the app should start Qt WebEngine for these arguments (argv as a
    // list) and QT_QPA_PLATFORM: no for --demo (made-up data, nothing to show)
    // and for the offscreen and minimal platforms (tests, `omarchy agent look`),
    // where Chromium has no window to draw in. main.cpp asks this before the
    // QGuiApplication exists, so it takes plain values.
    static bool embedWanted(const QStringList &arguments, const QString &platformEnvironment);
    // Set by main.cpp once it knows whether QtWebEngineQuick::initialize() ran.
    // Default false: tests and every other context never embed.
    void setEmbedAvailable(bool available) { m_embedAvailable = available; }
    bool embedAvailable() const { return m_embedAvailable; }

    QString url() const { return m_url; }
    QString state() const { return m_state; }

    // Asks the address again. Also done when the address changes.
    Q_INVOKABLE void reload();
    // Puts the address on the clipboard. False without an address.
    Q_INVOKABLE bool copyAddress();
    // Opens it in the default browser. False without an address or when it failed.
    Q_INVOKABLE bool openExternal();

signals:
    void urlChanged();
    void stateChanged();

private:
    void syncUrl();
    void setState(const QString &state);

    Worktree *m_worktree;
    Worktree::Probe m_probe;
    Opener m_opener;
    Copier m_copier;
    QString m_url;
    QString m_state = "none";
    bool m_embedAvailable = false;
    int m_generation = 0;
};

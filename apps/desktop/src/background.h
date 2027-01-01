#pragma once

#include <QObject>
#include <QSettings>
#include <functional>

// Whether Candeia starts with the computer and stays running when its window is closed (ADR 0101), so the web and the phone reach
// the folders and the models of this computer without the person opening anything.
//
// The one place that says it is on is the autostart file of the desktop ($XDG_CONFIG_HOME/autostart/candeia.desktop): turning it off
// in the system's own list of startup applications turns it off here too, and it is never written again by itself.
class Background : public QObject {
    Q_OBJECT
    // False in `--demo` and in a run against a server given by CANDEIA_URL: closing the window quits, as in any program.
    Q_PROPERTY(bool available READ available CONSTANT)
    Q_PROPERTY(bool enabled READ enabled WRITE setEnabled NOTIFY enabledChanged)
    // Started by the desktop, with `--background`: no window until someone asks for it.
    Q_PROPERTY(bool startHidden READ startHidden CONSTANT)
    // The desktop is ending: closing the window must not hold it.
    Q_PROPERTY(bool ending READ ending NOTIFY endingChanged)

public:
    using Notifier = std::function<void(const QString &title, const QString &body)>;
    struct Options {
        bool available = false;
        bool startHidden = false;
        // Only the installed app turns itself on; a build folder never does.
        bool installed = false;
        QString autostartFile;
        QString executable;
    };

    Background(const Options &options, QSettings *settings, QObject *parent = nullptr);

    static QString defaultAutostartFile();

    bool available() const { return m_options.available; }
    bool startHidden() const { return m_options.startHidden; }
    bool ending() const { return m_ending; }
    bool enabled() const;
    void setEnabled(bool on);
    void setNotifier(Notifier notifier) { m_notifier = std::move(notifier); }
    void setEnding();

    // The first sign-in on this computer turns it on, once. What the person decides after that stays.
    void signedIn();
    // The window was closed and the app goes on: said once, the first time.
    Q_INVOKABLE void windowHidden();

signals:
    void enabledChanged();
    void endingChanged();
    void showRequested();

private:
    bool write();

    Options m_options;
    QSettings *m_settings;
    Notifier m_notifier;
    bool m_ending = false;
};

#pragma once

#include <QDBusConnection>
#include <QDBusVariant>
#include <QObject>

// Whether the desktop asks for a light or a dark look, followed live. It is the standard setting
// of the desktop portal (`org.freedesktop.appearance color-scheme`), which Linux Mint serves
// through xdg-desktop-portal-xapp (System Settings > Themes, "Dark mode"/"Light mode").
//
// The size of the text needs nothing here: Cinnamon puts its text scaling in the X server's Xft.dpi
// and Qt scales the whole window by it.
class Appearance : public QObject {
    Q_OBJECT

public:
    enum Scheme { NoPreference = 0, PrefersDark = 1, PrefersLight = 2 };

    explicit Appearance(const QDBusConnection &bus = QDBusConnection::sessionBus(), QObject *parent = nullptr);

    // Reads the setting. It waits a moment for the answer, so that the first frame already has
    // the right colours; a portal that is still starting answers later, through `changed`.
    void start();

    Scheme scheme() const { return m_scheme; }

    // The scheme inside a portal reply, which wraps the number in one or two variants.
    static Scheme schemeOf(const QVariant &value);

signals:
    void changed();

private slots:
    void settingChanged(const QString &group, const QString &key, const QDBusVariant &value);

private:
    void set(Scheme scheme);

    QDBusConnection m_bus;
    Scheme m_scheme = NoPreference;
};

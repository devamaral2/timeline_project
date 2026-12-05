#pragma once

#include <QColor>
#include <QFileSystemWatcher>
#include <QHash>
#include <QLocalSocket>
#include <QObject>
#include <QProcess>
#include <QTimer>
#include <QVariantMap>

// Follows the Omarchy theme live: its whole palette, whether it is light or
// dark, and Hyprland's window rounding as radius.
class Theme : public QObject {
    Q_OBJECT
    Q_PROPERTY(QColor accent READ accent NOTIFY changed)
    Q_PROPERTY(QColor accentForeground READ accentForeground NOTIFY changed)
    Q_PROPERTY(QColor background READ background NOTIFY changed)
    Q_PROPERTY(QColor foreground READ foreground NOTIFY changed)
    Q_PROPERTY(QVariantMap colors READ colors NOTIFY changed)
    Q_PROPERTY(bool light READ light NOTIFY changed)
    Q_PROPERTY(int radius READ radius NOTIFY changed)

    // Braid's tokens, all derived from the Omarchy palette so QML never
    // hard-codes a colour: surfaces are the background mixed toward the
    // foreground by a few percent.
    Q_PROPERTY(QColor bg READ bg NOTIFY changed)
    Q_PROPERTY(QColor surface READ surface NOTIFY changed)
    Q_PROPERTY(QColor surfaceAlt READ surfaceAlt NOTIFY changed)
    Q_PROPERTY(QColor hover READ hover NOTIFY changed)
    Q_PROPERTY(QColor fg READ fg NOTIFY changed)
    Q_PROPERTY(QColor muted READ muted NOTIFY changed)
    Q_PROPERTY(QColor border READ border NOTIFY changed)
    Q_PROPERTY(QColor hairline READ hairline NOTIFY changed)
    Q_PROPERTY(QColor input READ input NOTIFY changed)
    Q_PROPERTY(QColor brand READ brand NOTIFY changed)
    Q_PROPERTY(QColor brandSoft READ brandSoft NOTIFY changed)
    Q_PROPERTY(QColor primary READ primary NOTIFY changed)
    Q_PROPERTY(QColor primaryFg READ primaryFg NOTIFY changed)
    Q_PROPERTY(QColor warning READ warning NOTIFY changed)
    Q_PROPERTY(QColor destructive READ destructive NOTIFY changed)
    Q_PROPERTY(QColor routine READ routine NOTIFY changed)

public:
    // Tests pass a temp directory, a fake hyprctl, and their own event socket.
    explicit Theme(const QString &currentDirectory = {}, QObject *parent = nullptr, const QString &hyprctl = {},
                   const QString &hyprlandEvents = {});
    ~Theme() override;

    QColor accent() const { return color("accent"); }
    QColor accentForeground() const;
    QColor background() const { return color("background"); }
    QColor foreground() const { return color("foreground"); }
    QVariantMap colors() const;
    bool light() const { return m_light; }
    int radius() const { return m_radius; }

    QColor bg() const { return background(); }
    QColor fg() const { return foreground(); }
    QColor brand() const { return accent(); }
    QColor primary() const { return foreground(); }
    QColor primaryFg() const { return background(); }
    QColor surface() const { return mixed(0.04); }
    QColor surfaceAlt() const { return mixed(0.07); }
    QColor hover() const { return mixed(0.10); }
    QColor muted() const;
    QColor border() const { return mixed(0.14); }
    QColor hairline() const { return mixed(0.09); }
    QColor input() const { return mixed(0.35); }
    QColor brandSoft() const;
    QColor warning() const { return color("yellow"); }
    QColor destructive() const { return color("red"); }
    QColor routine() const { return color("blue"); }

    // A project's colour and glyph (see projectglyphs.h). Read `theme.light`
    // or `theme.muted` in the binding that calls these so it re-evaluates when
    // the palette changes.
    Q_INVOKABLE QColor projectColor(const QString &name, bool personal) const;
    Q_INVOKABLE QString projectGlyph(const QString &name, bool personal) const;
    Q_INVOKABLE QColor typeColor(const QString &type) const;

    struct Palette {
        QHash<QString, QColor> colors;
        bool light = false;
    };
    static Palette readThemeColors(const QString &path);

signals:
    void changed();

private:
    QColor color(const QString &key) const;
    // The background moved `amount` of the way toward the foreground.
    QColor mixed(double amount) const;
    void reload();
    void refreshRounding();

    QString m_directory;
    QHash<QString, QColor> m_colors;
    bool m_light = false;
    QFileSystemWatcher m_watcher;
    QTimer m_debounce;
    QString m_hyprctl;
    int m_radius = 0;
    bool m_roundingAgain = false;
    QProcess m_roundingProcess;
    QTimer m_roundingTimeout;
    QLocalSocket m_events;
    QTimer m_reconnect;
};

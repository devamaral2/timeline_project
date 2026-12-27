#pragma once

#include <QColor>
#include <QFileSystemWatcher>
#include <QHash>
#include <QLocalSocket>
#include <QObject>
#include <QProcess>
#include <QTimer>
#include <QVariantMap>

#include "braidtokens.h"

// Two sources for the look, chosen by whether the desktop has a palette of its own:
//
// - Linux Mint (any desktop without Omarchy's files): the design system's own tokens
//   (packages/theme, in braidtokens.h), fonts and corner radii. Névoa when the desktop is light,
//   Noite when it is dark; main.cpp hands over the desktop's choice (see Appearance).
// - Omarchy: follows its theme live: its whole palette, whether it is light or
// dark, Hyprland's window rounding as radius, and the desktop's text size
// (`[font] base-size` of the shell's config) as the type scale.
class Theme : public QObject {
    Q_OBJECT
    Q_PROPERTY(QColor accent READ accent NOTIFY changed)
    Q_PROPERTY(QColor accentForeground READ accentForeground NOTIFY changed)
    Q_PROPERTY(QColor background READ background NOTIFY changed)
    Q_PROPERTY(QColor foreground READ foreground NOTIFY changed)
    Q_PROPERTY(QVariantMap colors READ colors NOTIFY changed)
    Q_PROPERTY(bool light READ light NOTIFY changed)
    Q_PROPERTY(int radius READ radius NOTIFY changed)

    // Whether the look is the design system's own (no palette of the desktop's to follow).
    Q_PROPERTY(bool designSystem READ designSystem NOTIFY changed)

    // Braid's tokens, so QML never hard-codes a colour. From an Omarchy palette they are all
    // derived: surfaces are the background mixed toward the foreground by a few percent.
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
    // The brand in small text and thin icons: a darker step on a light surface.
    Q_PROPERTY(QColor brandText READ brandText NOTIFY changed)
    Q_PROPERTY(QColor brandSoft READ brandSoft NOTIFY changed)
    Q_PROPERTY(QColor primary READ primary NOTIFY changed)
    Q_PROPERTY(QColor primaryFg READ primaryFg NOTIFY changed)
    Q_PROPERTY(QColor warning READ warning NOTIFY changed)
    Q_PROPERTY(QColor destructive READ destructive NOTIFY changed)
    Q_PROPERTY(QColor routine READ routine NOTIFY changed)
    // The kinds of a task of the person (a common one takes `routine`).
    Q_PROPERTY(QColor meal READ meal NOTIFY changed)
    Q_PROPERTY(QColor sleep READ sleep NOTIFY changed)
    Q_PROPERTY(QColor training READ training NOTIFY changed)

    // The emblem's three strands.
    Q_PROPERTY(QColor strandBack READ strandBack NOTIFY changed)
    Q_PROPERTY(QColor strandBrand READ strandBrand NOTIFY changed)
    Q_PROPERTY(QColor strandInk READ strandInk NOTIFY changed)

    // The corner radius of a shape, by the radius it has at most in this app's design:
    // `theme.corners[4]` for a button or a field, 6 and 8 for cards, 14 for dialogs. The design
    // system answers with its own scale (5, 8, 10, 14, 18); Omarchy caps it at the window rounding.
    Q_PROPERTY(QVariantMap corners READ corners NOTIFY changed)

    // Text follows the desktop's size: `baseSize` is the shell's `[font]
    // base-size` (12 by default) and `textScale` is baseSize / 12. The named
    // sizes are the type scale at 12 px, multiplied by the scale and rounded to
    // whole pixels, so QML never writes a literal font.pixelSize. Each name is
    // the size it has at 12: micro 9, tiny 10, small 11, body 12, label 13,
    // title 14, lead 15, large 16, heading 17, headline 20, display 24, hero 26.
    Q_PROPERTY(int baseSize READ baseSize NOTIFY textSizeChanged)
    Q_PROPERTY(qreal textScale READ textScale NOTIFY textSizeChanged)
    Q_PROPERTY(int textMicro READ textMicro NOTIFY textSizeChanged)
    Q_PROPERTY(int textTiny READ textTiny NOTIFY textSizeChanged)
    Q_PROPERTY(int textSmall READ textSmall NOTIFY textSizeChanged)
    Q_PROPERTY(int textBody READ textBody NOTIFY textSizeChanged)
    Q_PROPERTY(int textLabel READ textLabel NOTIFY textSizeChanged)
    Q_PROPERTY(int textTitle READ textTitle NOTIFY textSizeChanged)
    Q_PROPERTY(int textLead READ textLead NOTIFY textSizeChanged)
    Q_PROPERTY(int textLarge READ textLarge NOTIFY textSizeChanged)
    Q_PROPERTY(int textHeading READ textHeading NOTIFY textSizeChanged)
    Q_PROPERTY(int textHeadline READ textHeadline NOTIFY textSizeChanged)
    Q_PROPERTY(int textDisplay READ textDisplay NOTIFY textSizeChanged)
    Q_PROPERTY(int textHero READ textHero NOTIFY textSizeChanged)

    // The one family for branch names, keys, counters and paths. On Omarchy
    // "monospace", resolved by fontconfig to its font.
    Q_PROPERTY(QString mono READ mono NOTIFY changed)
    // The families of the interface and of titles; on Omarchy both are the desktop's font.
    Q_PROPERTY(QString sans READ sans NOTIFY changed)
    Q_PROPERTY(QString display READ display NOTIFY changed)
    // The dim layer behind an overlay.
    Q_PROPERTY(QColor scrim READ scrim NOTIFY changed)

public:
    // Tests pass a temp directory, a fake hyprctl, their own event socket, and
    // their own copy of the user's shell.toml. Without a directory the user's
    // file is ~/.config/omarchy/shell.toml, or $CANDEIA_SHELL_TOML when set (a
    // scratch file to look at another size). With a directory, and no path,
    // it is <directory>/shell.toml, so a test never reads the user's own.
    explicit Theme(const QString &currentDirectory = {}, QObject *parent = nullptr, const QString &hyprctl = {},
                   const QString &hyprlandEvents = {}, const QString &userShell = {});
    ~Theme() override;

    enum Scheme { Light, Dark, Black };
    // The design system's palette to use while the desktop has none of its own.
    void setScheme(Scheme scheme);
    Scheme scheme() const { return m_scheme; }
    bool designSystem() const { return m_colors.isEmpty(); }
    // Makes the fonts compiled into the app available. Once, before the first window.
    static void loadFonts();

    QColor accent() const { return color("accent"); }
    QColor accentForeground() const;
    QColor background() const { return color("background"); }
    QColor foreground() const { return color("foreground"); }
    QVariantMap colors() const;
    bool light() const { return m_light; }
    int radius() const { return designSystem() ? BraidTokens::kRadiusXl : m_radius; }

    QColor bg() const { return background(); }
    QColor fg() const { return foreground(); }
    QColor brand() const { return accent(); }
    QColor brandText() const { return designSystem() ? own().brandAccent : accent(); }
    QColor primary() const { return designSystem() ? own().primary : foreground(); }
    QColor primaryFg() const { return designSystem() ? own().primaryForeground : background(); }
    QColor surface() const { return designSystem() ? own().card : mixed(0.04); }
    QColor surfaceAlt() const { return designSystem() ? own().secondary : mixed(0.07); }
    QColor hover() const { return designSystem() ? own().accent : mixed(0.10); }
    QColor muted() const;
    QColor border() const { return designSystem() ? own().border : mixed(0.14); }
    QColor hairline() const { return designSystem() ? own().hairline : mixed(0.09); }
    QColor input() const { return designSystem() ? own().input : mixed(0.35); }
    QColor brandSoft() const;
    QColor warning() const { return color("yellow"); }
    QColor destructive() const { return color("red"); }
    QColor routine() const { return color("blue"); }
    QColor meal() const { return color("orange"); }
    QColor sleep() const { return color("magenta"); }
    QColor training() const { return color("green"); }
    QColor strandBack() const;
    QColor strandBrand() const { return designSystem() ? own().strandDestaque : accent(); }
    QColor strandInk() const { return designSystem() ? own().strandTinta : foreground(); }
    QColor scrim() const;
    QVariantMap corners() const;
    QString mono() const;
    QString sans() const;
    QString display() const;

    int baseSize() const { return m_baseSize; }
    qreal textScale() const { return m_baseSize / 12.0; }
    int textMicro() const { return scaled(9); }
    int textTiny() const { return scaled(10); }
    int textSmall() const { return scaled(11); }
    int textBody() const { return scaled(12); }
    int textLabel() const { return scaled(13); }
    int textTitle() const { return scaled(14); }
    int textLead() const { return scaled(15); }
    int textLarge() const { return scaled(16); }
    int textHeading() const { return scaled(17); }
    int textHeadline() const { return scaled(20); }
    int textDisplay() const { return scaled(24); }
    int textHero() const { return scaled(26); }

    // The colour of a project's hue (-1: the neutral one) and of an artifact
    // type (see tones.h). Read `theme.light` or `theme.muted` in the binding
    // that calls these so it re-evaluates when the palette changes.
    Q_INVOKABLE QColor projectColor(int hue) const;
    Q_INVOKABLE QColor typeColor(const QString &type) const;

    struct Palette {
        QHash<QString, QColor> colors;
        bool light = false;
    };
    static Palette readThemeColors(const QString &path);
    // The `[font] base-size` of a shell.toml in whole pixels, or 0 when the
    // file has none (or not a positive number).
    static int readBaseSize(const QString &path);

signals:
    void changed();
    void textSizeChanged();

private:
    const BraidTokens::Palette &own() const;
    QColor color(const QString &key) const;
    // The background moved `amount` of the way toward the foreground.
    QColor mixed(double amount) const;
    int scaled(int atTwelve) const { return qRound(atTwelve * textScale()); }
    void reload();
    void refreshRounding();

    QString m_directory;
    QString m_userShell;
    int m_baseSize = 12;
    QHash<QString, QColor> m_colors;
    Scheme m_scheme = Light;
    bool m_light = true;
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

#pragma once

#include <QColor>
#include <QString>

// The tones of the app, from an oklch hue. A project's hue comes from the server
// (its mark, ADR 0034); the lightness and chroma are the theme's, as on the web
// and on Android.
namespace Tones {

QColor oklchColor(double lightness, double chroma, double hueDegrees);
// Dark theme L .8 C .08, light theme L .53 C .09, as the web's `tag` tone.
QColor tagColor(int hue, bool light);
// The type capsule's tone (dark L .8 C .095, light L .53 C .1); a type without a
// hue gets the neutral colour.
QColor typeColor(const QString &type, bool light, const QColor &neutral);

} // namespace Tones

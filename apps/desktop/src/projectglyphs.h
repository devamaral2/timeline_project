#pragma once

#include <QColor>
#include <QString>

// Deterministic project identity, the same rule as the web and the Android app:
// the colour comes from oklch with a hue taken from the project name, the glyph
// is one of 144 line drawings: the automatic one comes from the web's glyph
// hash over the fifteen named glyphs, the personal project always gets `wave`.
namespace ProjectGlyphs {

// hash = (hash * 31 + unit) over the name's UTF-16 units, as an unsigned 32-bit
// number (packages/theme hueForTag).
quint32 hashForTag(const QString &name);
int hueForTag(const QString &name);

int glyphCount();
// The personal project ("diario") always gets the pulse glyph.
int glyphIndex(const QString &name, bool personal);
QString glyphId(int index);
// SVG path data in a 16 x 16 box, to be stroked, never filled.
QString glyphPath(int index);

QColor oklchColor(double lightness, double chroma, double hueDegrees);
// Dark theme L .8 C .08, light theme L .53 C .09, as the web's `tag` tone.
QColor tagColor(const QString &name, bool light);
// The type capsule's tone (dark L .8 C .095, light L .53 C .1); a type without a
// hue gets the neutral colour.
QColor typeColor(const QString &type, bool light, const QColor &neutral);

} // namespace ProjectGlyphs

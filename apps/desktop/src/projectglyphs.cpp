#include "projectglyphs.h"

#include <QHash>
#include <QList>
#include <cmath>

namespace {

struct Glyph {
    const char *id;
    const char *path;
};

// The prototype's sixteen glyphs, with circles, rectangles and lines written as
// path data so one Shape can stroke each of them.
const QList<Glyph> &glyphs() {
    static const QList<Glyph> list{
        {"knot", "M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4"
                 "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7-1.7V5.8zM10.2 5.8h1.7a1.6 1.6 0 1 0-1.7-1.7V5.8z"
                 "M5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7zM10.2 10.2h1.7a1.6 1.6 0 1 1-1.7 1.7v-1.7z"},
        {"tile", "M4 2.5H12A1.5 1.5 0 0 1 13.5 4V12A1.5 1.5 0 0 1 12 13.5H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5Z"
                 "M7.2 2.5V13.5M7.2 8H13.5"},
        {"diamond", "M8 2L14 8L8 14L2 8ZM8 5.6L10.4 8L8 10.4L5.6 8Z"},
        {"benzene", "M8 2L13 4.9L13 11.1L8 14L3 11.1L3 4.9ZM8 4.4L11 6.1M11 9.9L8 11.6M5 6.1L5 9.9"},
        {"grid", "M4 2.5H12A1.5 1.5 0 0 1 13.5 4V12A1.5 1.5 0 0 1 12 13.5H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5Z"
                 "M8 2.5V13.5M2.5 8H13.5"},
        {"branch", "M2.5 5h3.2l4.2 6h3.6M9.9 5h3.6"},
        {"power", "M8 2.2V7.5M4.6 4.4a5.2 5.2 0 1 0 6.8 0"},
        {"hourglass", "M4 2.5H12M4 13.5H12M4.8 2.5v2.2L8 8l3.2-3.3V2.5M4.8 13.5v-2.2L8 8l3.2 3.3v2.2"},
        {"house", "M2.5 7.5L8 2.8l5.5 4.7M4.2 6.3v6.9h7.6V6.3M6.8 13.2V9.7h2.4v3.5"},
        {"wave", "M2 8.2c1.4-3.4 3.2-3.4 4.4 0s3 3.4 4.4 0 2.2-2.2 3.2-.2"},
        {"sun", "M5.4 8A2.6 2.6 0 1 0 10.6 8A2.6 2.6 0 1 0 5.4 8ZM8 2V3.4M8 12.6V14M2 8H3.4M12.6 8H14"
                "M3.8 3.8L4.8 4.8M11.2 11.2L12.2 12.2M12.2 3.8L11.2 4.8M4.8 11.2L3.8 12.2"},
        {"currency", "M4.9 8A3.1 3.1 0 1 0 11.1 8A3.1 3.1 0 1 0 4.9 8ZM3.4 3.4L5.6 5.6M12.6 3.4L10.4 5.6"
                     "M3.4 12.6L5.6 10.4M12.6 12.6L10.4 10.4"},
        {"target", "M2.5 8A5.5 5.5 0 1 0 13.5 8A5.5 5.5 0 1 0 2.5 8ZM6 8A2 2 0 1 0 10 8A2 2 0 1 0 6 8Z"},
        {"cluster", "M8 2.2L9.6 3.8L8 5.4L6.4 3.8ZM8 10.6L9.6 12.2L8 13.8L6.4 12.2Z"
                    "M3.8 6.4L5.4 8L3.8 9.6L2.2 8ZM12.2 6.4L13.8 8L12.2 9.6L10.6 8Z"},
        {"spark", "M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z"},
        {"flag", "M4 2.5V13.8M4 3H12.4L10.4 6L12.4 9H4"},
    };
    return list;
}

const int kPulseGlyph = 9;

// The type hues of the web's artifact capsule (artifact-model.ts).
const QHash<QString, double> &typeHues() {
    static const QHash<QString, double> hues{
        {"text", 187.8},     {"news", 212},   {"email_summary", 38}, {"whatsapp_summary", 152},
        {"youtube_transcript", 14}, {"food", 72}, {"sleep", 287.8},  {"training", 134.8},
        {"workout", 232.5},  {"skill", 212},  {"agent", 187.8},     {"router", 252},
    };
    return hues;
}

double encode(double linear) {
    const double x = std::min(1.0, std::max(0.0, linear));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * std::pow(x, 1 / 2.4) - 0.055;
}

} // namespace

namespace ProjectGlyphs {

quint32 hashForTag(const QString &name) {
    quint32 hash = 0;
    for (const QChar unit : name)
        hash = hash * 31u + unit.unicode();
    return hash;
}

int hueForTag(const QString &name) {
    return int(hashForTag(name) % 360u);
}

int glyphCount() {
    return int(glyphs().size());
}

int glyphIndex(const QString &name, bool personal) {
    if (personal || name.compare("diario", Qt::CaseInsensitive) == 0)
        return kPulseGlyph;
    return int(hashForTag(name) % quint32(glyphCount()));
}

QString glyphId(int index) {
    return QString::fromLatin1(glyphs().value(index, glyphs().first()).id);
}

QString glyphPath(int index) {
    return QString::fromLatin1(glyphs().value(index, glyphs().first()).path);
}

QColor oklchColor(double lightness, double chroma, double hueDegrees) {
    const double radians = hueDegrees * M_PI / 180.0;
    const double a = chroma * std::cos(radians), b = chroma * std::sin(radians);
    const double l = std::pow(lightness + 0.3963377774 * a + 0.2158037573 * b, 3);
    const double m = std::pow(lightness - 0.1055613458 * a - 0.0638541728 * b, 3);
    const double s = std::pow(lightness - 0.0894841775 * a - 1.2914855480 * b, 3);
    const double red = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const double green = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const double blue = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    return QColor::fromRgbF(encode(red), encode(green), encode(blue));
}

QColor tagColor(const QString &name, bool light) {
    return oklchColor(light ? 0.53 : 0.8, light ? 0.09 : 0.08, hueForTag(name));
}

QColor typeColor(const QString &type, bool light, const QColor &neutral) {
    const auto it = typeHues().constFind(type);
    if (it == typeHues().constEnd())
        return neutral;
    return oklchColor(light ? 0.53 : 0.8, light ? 0.1 : 0.095, *it);
}

} // namespace ProjectGlyphs

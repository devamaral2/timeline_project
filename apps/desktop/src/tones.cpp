#include "tones.h"

#include <QHash>
#include <cmath>

namespace {

// The type hues of the web's artifact capsule (artifact-model.ts).
const QHash<QString, double> &typeHues() {
    static const QHash<QString, double> hues{
        {"text", 187.8},     {"news", 212},   {"email_summary", 38}, {"whatsapp_summary", 152},
        {"youtube_transcript", 14}, {"web_page", 170}, {"food", 72}, {"sleep", 287.8},  {"training", 134.8},
        {"workout", 232.5},  {"skill", 212},  {"agent", 187.8},     {"router", 252},
    };
    return hues;
}

double encode(double linear) {
    const double x = std::min(1.0, std::max(0.0, linear));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * std::pow(x, 1 / 2.4) - 0.055;
}

} // namespace

namespace Tones {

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

QColor tagColor(int hue, bool light) {
    return oklchColor(light ? 0.53 : 0.8, light ? 0.09 : 0.08, hue);
}

QColor typeColor(const QString &type, bool light, const QColor &neutral) {
    const auto it = typeHues().constFind(type);
    if (it == typeHues().constEnd())
        return neutral;
    return oklchColor(light ? 0.53 : 0.8, light ? 0.1 : 0.095, *it);
}

} // namespace Tones

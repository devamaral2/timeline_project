// GERADO por scripts/theme/generate-desktop-tokens.ts — não edite; rode `pnpm generate:desktop-tokens`.
// A fonte da verdade está em packages/theme/src/tokens.ts.
#pragma once

#include <QRgb>

namespace BraidTokens {

struct Palette {
    QRgb background;
    QRgb foreground;
    QRgb card;
    QRgb cardForeground;
    QRgb primary;
    QRgb primaryForeground;
    QRgb secondary;
    QRgb secondaryForeground;
    QRgb muted;
    QRgb mutedForeground;
    QRgb accent;
    QRgb accentForeground;
    QRgb destructive;
    QRgb destructiveForeground;
    QRgb warning;
    QRgb success;
    QRgb border;
    QRgb hairline;
    QRgb input;
    QRgb ring;
    QRgb brand;
    QRgb brandAccent;
    QRgb brandSoft;
    QRgb strandTile;
    QRgb strandNevoa;
    QRgb strandDestaque;
    QRgb strandTinta;
    QRgb sleep;
    QRgb training;
    QRgb meal;
    QRgb routine;
};

// Névoa, the light theme.
inline constexpr Palette kLight{
    0xfff1f5f6, // background
    0xff152429, // foreground
    0xffffffff, // card
    0xff152429, // cardForeground
    0xff203d46, // primary
    0xffffffff, // primaryForeground
    0xffe5edf0, // secondary
    0xff152429, // secondaryForeground
    0xffe5edf0, // muted
    0xff586a70, // mutedForeground
    0xffdde6ea, // accent
    0xff152429, // accentForeground
    0xffaa474f, // destructive
    0xffffffff, // destructiveForeground
    0xff8f611e, // warning
    0xff2e8a7a, // success
    0xffd9e3e6, // border
    0xffb9c7cb, // hairline
    0xff808f95, // input
    0xff2e8a7a, // ring
    0xff2e8a7a, // brand
    0xff1e796b, // brandAccent
    0xffe2f5f2, // brandSoft
    0xffe5edf0, // strandTile
    0xffacc4cc, // strandNevoa
    0xff3c9f91, // strandDestaque
    0xff203d46, // strandTinta
    0xff6962a2, // sleep
    0xff52783b, // training
    0xff8f611e, // meal
    0xff19759b, // routine
};

// Noite, the dark theme.
inline constexpr Palette kDark{
    0xff171720, // background
    0xffece8df, // foreground
    0xff1d1e2a, // card
    0xffece8df, // cardForeground
    0xffece8df, // primary
    0xff1d1e2a, // primaryForeground
    0xff202330, // secondary
    0xffece8df, // secondaryForeground
    0xff202330, // muted
    0xffa0a7cb, // mutedForeground
    0xff2b2f43, // accent
    0xffece8df, // accentForeground
    0xfffda0a3, // destructive
    0xff1d1e2a, // destructiveForeground
    0xffe2b57c, // warning
    0xff00b5ab, // success
    0xff323444, // border
    0xff2b2d3c, // hairline
    0xff666b7f, // input
    0xff00b5ab, // ring
    0xff00b5ab, // brand
    0xff34cfc4, // brandAccent
    0xff143b3d, // brandSoft
    0xff1d1e2a, // strandTile
    0xff686e87, // strandNevoa
    0xff00b5ab, // strandDestaque
    0xffece8df, // strandTinta
    0xffbab5f5, // sleep
    0xffa5cb90, // training
    0xffe2b57c, // meal
    0xff80c8ee, // routine
};

// Preto, the dark theme on pure black.
inline constexpr Palette kBlack{
    0xff000000, // background
    0xfff3f3f6, // foreground
    0xff0b0b0e, // card
    0xfff3f3f6, // cardForeground
    0xfff3f3f6, // primary
    0xff0b0b0e, // primaryForeground
    0xff141418, // secondary
    0xfff3f3f6, // secondaryForeground
    0xff141418, // muted
    0xff9394a1, // mutedForeground
    0xff1d1d24, // accent
    0xfff3f3f6, // accentForeground
    0xfff48992, // destructive
    0xff0b0b0e, // destructiveForeground
    0xffebb868, // warning
    0xff2dc4b6, // success
    0xff232329, // border
    0xff1b1b21, // hairline
    0xff666775, // input
    0xff2dc4b6, // ring
    0xff2dc4b6, // brand
    0xff44d9cb, // brandAccent
    0xff092623, // brandSoft
    0xff0b0b0e, // strandTile
    0xff5c5d6b, // strandNevoa
    0xff2dc4b6, // strandDestaque
    0xfff3f3f6, // strandTinta
    0xffbab5f5, // sleep
    0xffa5cb90, // training
    0xffebb868, // meal
    0xff78b7f5, // routine
};

inline constexpr int kRadiusXs = 5;
inline constexpr int kRadiusSm = 8;
inline constexpr int kRadiusMd = 10;
inline constexpr int kRadiusLg = 14;
inline constexpr int kRadiusXl = 18;

} // namespace BraidTokens

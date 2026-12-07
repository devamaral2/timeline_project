#pragma once

#include <QByteArray>
#include <QImage>
#include <QString>

// A picture attached to a message to Claude Code (ticket 276), ready to send: what the
// API takes (png, jpeg, gif or webp, small enough) and a thumbnail for the composer.
struct PreparedImage {
    bool ok = false;
    QString mediaType;
    QByteArray data;
    QString preview; // a data: URL of a small png
    int width = 0;
    int height = 0;
    QString error;   // `notAnImage`
};

// The longest side and the size in bytes a picture is cut down to before it is sent.
constexpr int kImageMaxSide = 2000;
constexpr qint64 kImageMaxBytes = 3'500'000;

// Checks the bytes are a picture and keeps them as they are when they fit; a larger one
// is scaled down and written as png (jpeg when that is still too big).
PreparedImage prepareImage(const QByteArray &bytes);
// A picture that came from the clipboard, as a png.
PreparedImage prepareImage(const QImage &image);

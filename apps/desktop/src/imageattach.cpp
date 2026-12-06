#include "imageattach.h"

#include <QBuffer>
#include <QImageReader>

namespace {

constexpr int kThumbnailSide = 96;

QByteArray encode(const QImage &image, const char *format, int quality = -1) {
    QByteArray out;
    QBuffer buffer(&out);
    buffer.open(QIODevice::WriteOnly);
    image.save(&buffer, format, quality);
    return out;
}

QString thumbnailOf(const QImage &image) {
    const QImage small = image.scaled(kThumbnailSide, kThumbnailSide, Qt::KeepAspectRatio, Qt::SmoothTransformation);
    return QStringLiteral("data:image/png;base64,") + QString::fromLatin1(encode(small, "PNG").toBase64());
}

QString mediaTypeOf(const QByteArray &format) {
    const QByteArray lower = format.toLower();
    if (lower == "png")
        return QStringLiteral("image/png");
    if (lower == "jpg" || lower == "jpeg")
        return QStringLiteral("image/jpeg");
    if (lower == "gif")
        return QStringLiteral("image/gif");
    if (lower == "webp")
        return QStringLiteral("image/webp");
    return {};
}

// `image` as it will be sent: `original` when it fits, else scaled and re-encoded.
PreparedImage finish(const QImage &image, const QByteArray &original, const QString &originalType) {
    PreparedImage out;
    out.width = image.width();
    out.height = image.height();
    const bool fits = !original.isEmpty() && !originalType.isEmpty() && original.size() <= kImageMaxBytes
                      && std::max(image.width(), image.height()) <= kImageMaxSide;
    if (fits) {
        out.mediaType = originalType;
        out.data = original;
    } else {
        QImage scaled = image;
        if (std::max(image.width(), image.height()) > kImageMaxSide)
            scaled = image.scaled(kImageMaxSide, kImageMaxSide, Qt::KeepAspectRatio, Qt::SmoothTransformation);
        out.mediaType = QStringLiteral("image/png");
        out.data = encode(scaled, "PNG");
        if (out.data.size() > kImageMaxBytes) {
            out.mediaType = QStringLiteral("image/jpeg");
            out.data = encode(scaled.convertToFormat(QImage::Format_RGB32), "JPEG", 85);
        }
        out.width = scaled.width();
        out.height = scaled.height();
    }
    out.preview = thumbnailOf(image);
    out.ok = !out.data.isEmpty();
    return out;
}

} // namespace

PreparedImage prepareImage(const QByteArray &bytes) {
    QBuffer buffer;
    buffer.setData(bytes);
    buffer.open(QIODevice::ReadOnly);
    QImageReader reader(&buffer);
    // Upright, as the picture is meant to be seen: the thumbnail and a re-encoded copy must not be sideways
    // (the original bytes, when they fit, keep their own orientation tag).
    reader.setAutoTransform(true);
    const QString type = mediaTypeOf(reader.format());
    const QImage image = type.isEmpty() ? QImage() : reader.read();
    if (image.isNull()) {
        PreparedImage failed;
        failed.error = QStringLiteral("notAnImage");
        return failed;
    }
    return finish(image, bytes, type);
}

PreparedImage prepareImage(const QImage &image) {
    if (image.isNull()) {
        PreparedImage failed;
        failed.error = QStringLiteral("notAnImage");
        return failed;
    }
    return finish(image, {}, {});
}

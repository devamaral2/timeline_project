#include <QBuffer>
#include <QImageWriter>
#include <QtTest>

#include "imageattach.h"

namespace {

// A jpeg whose pixels are `width` x `height` and whose EXIF orientation says "turn it 90 degrees
// clockwise" (6): the tag is written by hand into an APP1 segment right after the start of the file.
QByteArray sidewaysJpeg(int width, int height) {
    QImage image(width, height, QImage::Format_RGB32);
    image.fill(Qt::darkGreen);
    QByteArray plain;
    QBuffer buffer(&plain);
    buffer.open(QIODevice::WriteOnly);
    image.save(&buffer, "JPEG");
    const QByteArray exif = QByteArray::fromHex("FFE1" "0022" "457869660000"             // APP1, "Exif\0\0"
                                                "4D4D002A00000008"                      // big-endian TIFF header
                                                "0001" "011200030000000100060000" "00000000"); // one entry: Orientation = 6
    return plain.left(2) + exif + plain.mid(2);
}

} // namespace

// What an attached picture is made of (ticket 276), without a window.
class ImageAttachTests : public QObject {
    Q_OBJECT

private slots:
    void aPictureTurnedByItsExifOrientationIsSentAndShownUpright() {
        // 4000 x 3000 stored, shown 3000 x 4000: too large, so it is scaled and written again.
        const PreparedImage image = prepareImage(sidewaysJpeg(4000, 3000));
        QVERIFY(image.ok);
        QCOMPARE(image.width, 1500);
        QCOMPARE(image.height, 2000);
        QImage sent;
        QVERIFY(sent.loadFromData(image.data));
        QCOMPARE(sent.size(), QSize(1500, 2000));
        QImage thumbnail;
        QVERIFY(thumbnail.loadFromData(QByteArray::fromBase64(image.preview.mid(image.preview.indexOf(',') + 1).toLatin1())));
        QVERIFY(thumbnail.height() > thumbnail.width());
    }

    void aSmallTurnedPictureKeepsItsOriginalBytesAndReportsTheUprightSize() {
        const QByteArray bytes = sidewaysJpeg(300, 200);
        const PreparedImage image = prepareImage(bytes);
        QVERIFY(image.ok);
        QCOMPARE(image.data, bytes); // fits: untouched, its orientation travels with it
        QCOMPARE(image.width, 200);
        QCOMPARE(image.height, 300);
    }
};

QTEST_MAIN(ImageAttachTests)
#include "imageattach_tests.moc"

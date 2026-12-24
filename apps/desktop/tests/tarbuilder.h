#pragma once

#include <QByteArray>
#include <QList>

// Makes a tar (ustar) by hand, for the tests of the extraction and of the package install (ticket #531): any name, any type, any link,
// the way a hostile archive would have them. Nothing here is a tar reader.
namespace tarbuilder {

struct Item {
    QByteArray name;
    char type = '0';
    QByteArray data;
    QByteArray link;
    int mode = 0644;
    QByteArray prefix;
};

inline void put(QByteArray &header, int at, const QByteArray &text, int max) {
    header.replace(at, qMin<qsizetype>(text.size(), max), text.left(max));
}

inline QByteArray octalField(qint64 value, int width) {
    QByteArray digits = QByteArray::number(value, 8);
    return QByteArray(width - 1 - digits.size(), '0') + digits + '\0';
}

inline QByteArray headerOf(const Item &item, qint64 size, bool breakSum = false) {
    QByteArray header(512, '\0');
    put(header, 0, item.name, 100);
    put(header, 100, octalField(item.mode, 8), 8);
    put(header, 108, octalField(0, 8), 8);
    put(header, 116, octalField(0, 8), 8);
    put(header, 124, octalField(size, 12), 12);
    put(header, 136, octalField(0, 12), 12);
    header[156] = item.type;
    put(header, 157, item.link, 100);
    put(header, 257, QByteArray("ustar\0", 6), 6);
    put(header, 263, "00", 2);
    put(header, 345, item.prefix, 155);
    for (int i = 148; i < 156; ++i)
        header[i] = ' ';
    qint64 sum = 0;
    for (const char c : header)
        sum += static_cast<uchar>(c);
    put(header, 148, QByteArray::number(sum + (breakSum ? 1 : 0), 8).rightJustified(6, '0') + QByteArray("\0 ", 2), 8);
    return header;
}

inline QByteArray padded(const QByteArray &data) {
    return data + QByteArray((512 - data.size() % 512) % 512, '\0');
}

inline QByteArray tarOf(const QList<Item> &items, bool end = true) {
    QByteArray tar;
    for (const Item &item : items) {
        const bool hasData = item.type == '0' || item.type == '\0' || item.type == 'x' || item.type == 'g';
        tar += headerOf(item, hasData ? item.data.size() : 0);
        if (hasData)
            tar += padded(item.data);
    }
    if (end)
        tar += QByteArray(1024, '\0');
    return tar;
}

inline QByteArray paxRecord(const QByteArray &key, const QByteArray &value) {
    QByteArray body = " " + key + "=" + value + "\n";
    int length = body.size() + 1;
    while (QByteArray::number(length).size() + body.size() != length)
        length = QByteArray::number(length).size() + int(body.size());
    return QByteArray::number(length) + body;
}


} // namespace tarbuilder

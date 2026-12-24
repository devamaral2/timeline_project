#include "tarextract.h"

#include <QByteArray>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QStringList>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>

namespace {

// ---- deflate (RFC 1951), after the structure of zlib's `puff`: slow and small, and it reads only what it is given ----

quint32 crcOf(quint32 crc, const char *data, size_t size) {
    static const std::vector<quint32> table = [] {
        std::vector<quint32> t(256);
        for (quint32 n = 0; n < 256; ++n) {
            quint32 c = n;
            for (int k = 0; k < 8; ++k)
                c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
            t[n] = c;
        }
        return t;
    }();
    crc = ~crc;
    for (size_t i = 0; i < size; ++i)
        crc = table[(crc ^ static_cast<uchar>(data[i])) & 0xFF] ^ (crc >> 8);
    return ~crc;
}

class Inflater {
public:
    Inflater(const uchar *in, size_t size, int fd, qint64 maxBytes) : m_in(in), m_size(size), m_fd(fd), m_max(maxBytes) {
        m_chunk.reserve(1 << 20);
    }

    // Reads blocks until the last one. On success `pos()` is the first byte after the stream.
    bool run() {
        for (;;) {
            unsigned last = 0, type = 0;
            if (!bits(1, &last) || !bits(2, &type))
                return false;
            bool good = false;
            switch (type) {
            case 0:
                good = storedBlock();
                break;
            case 1:
                good = fixedBlock();
                break;
            case 2:
                good = dynamicBlock();
                break;
            default:
                return fail("a block of a type that does not exist");
            }
            if (!good)
                return false;
            if (last)
                return flush();
        }
    }

    size_t pos() const { return m_pos; }
    qint64 produced() const { return m_total; }
    quint32 crc() const { return m_crc; }
    QString error() const { return m_error; }

private:
    struct Huffman {
        short count[16];
        short symbol[288];
    };

    bool fail(const QString &why) {
        if (m_error.isEmpty())
            m_error = why;
        return false;
    }

    bool bits(int need, unsigned *out) {
        quint64 value = m_bitBuf;
        while (m_bitCount < need) {
            if (m_pos >= m_size)
                return fail(QStringLiteral("the archive ends early"));
            value |= quint64(m_in[m_pos++]) << m_bitCount;
            m_bitCount += 8;
        }
        m_bitBuf = value >> need;
        m_bitCount -= need;
        *out = unsigned(value & ((quint64(1) << need) - 1));
        return true;
    }

    bool decode(const Huffman &h, int *symbol) {
        int code = 0, first = 0, index = 0;
        for (int length = 1; length <= 15; ++length) {
            unsigned bit = 0;
            if (!bits(1, &bit))
                return false;
            code |= int(bit);
            const int count = h.count[length];
            if (code - count < first) {
                *symbol = h.symbol[index + (code - first)];
                return true;
            }
            index += count;
            first += count;
            first <<= 1;
            code <<= 1;
        }
        return fail(QStringLiteral("a code that does not exist"));
    }

    // 0 for a complete code, negative for one that uses too much, positive for an incomplete one.
    static int construct(Huffman *h, const short *length, int n) {
        for (int len = 0; len <= 15; ++len)
            h->count[len] = 0;
        for (int symbol = 0; symbol < n; ++symbol)
            h->count[length[symbol]]++;
        if (h->count[0] == n)
            return 0;
        int left = 1;
        for (int len = 1; len <= 15; ++len) {
            left <<= 1;
            left -= h->count[len];
            if (left < 0)
                return left;
        }
        short offs[16];
        offs[1] = 0;
        for (int len = 1; len < 15; ++len)
            offs[len + 1] = short(offs[len] + h->count[len]);
        for (int symbol = 0; symbol < n; ++symbol)
            if (length[symbol] != 0)
                h->symbol[offs[length[symbol]]++] = short(symbol);
        return left;
    }

    bool put(uchar byte) {
        if (m_total >= m_max)
            return fail(QStringLiteral("more bytes than the limit"));
        m_window[m_wpos & 0x7FFF] = byte;
        ++m_wpos;
        ++m_total;
        m_chunk.push_back(char(byte));
        return m_chunk.size() < (1 << 20) || flush();
    }

    bool flush() {
        size_t done = 0;
        while (done < m_chunk.size()) {
            const ssize_t n = ::write(m_fd, m_chunk.data() + done, m_chunk.size() - done);
            if (n < 0 && errno == EINTR)
                continue;
            if (n <= 0)
                return fail(QStringLiteral("the file could not be written"));
            done += size_t(n);
        }
        m_crc = crcOf(m_crc, m_chunk.data(), m_chunk.size());
        m_chunk.clear();
        return true;
    }

    bool storedBlock() {
        m_bitBuf = 0;
        m_bitCount = 0;
        if (m_pos + 4 > m_size)
            return fail(QStringLiteral("the archive ends early"));
        const unsigned len = m_in[m_pos] | (unsigned(m_in[m_pos + 1]) << 8);
        const unsigned inverse = m_in[m_pos + 2] | (unsigned(m_in[m_pos + 3]) << 8);
        m_pos += 4;
        if (len != (~inverse & 0xFFFF))
            return fail(QStringLiteral("a stored block with a wrong length"));
        if (m_pos + len > m_size)
            return fail(QStringLiteral("the archive ends early"));
        for (unsigned i = 0; i < len; ++i)
            if (!put(m_in[m_pos++]))
                return false;
        return true;
    }

    bool codes(const Huffman &lencode, const Huffman &distcode) {
        static const short lens[29] = {3,  4,  5,  6,  7,  8,  9,  10, 11,  13,  15,  17,  19,  23, 27,
                                       31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
        static const short lext[29] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
        static const short dists[30] = {1,   2,   3,   4,   5,   7,    9,    13,   17,   25,   33,   49,   65,    97,    129,
                                        193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577};
        static const short dext[30] = {0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13};
        for (;;) {
            int symbol = 0;
            if (!decode(lencode, &symbol))
                return false;
            if (symbol < 256) {
                if (!put(uchar(symbol)))
                    return false;
            } else if (symbol == 256) {
                return true;
            } else {
                symbol -= 257;
                if (symbol >= 29)
                    return fail(QStringLiteral("a length that does not exist"));
                unsigned extra = 0;
                if (!bits(lext[symbol], &extra))
                    return false;
                const int length = lens[symbol] + int(extra);
                int distSymbol = 0;
                if (!decode(distcode, &distSymbol))
                    return false;
                if (distSymbol >= 30)
                    return fail(QStringLiteral("a distance that does not exist"));
                if (!bits(dext[distSymbol], &extra))
                    return false;
                const qint64 distance = dists[distSymbol] + qint64(extra);
                if (distance > qMin<qint64>(m_total, 32768))
                    return fail(QStringLiteral("a distance before the start"));
                for (int i = 0; i < length; ++i)
                    if (!put(m_window[(m_wpos - size_t(distance)) & 0x7FFF]))
                        return false;
            }
        }
    }

    bool fixedBlock() {
        short lengths[288];
        int symbol = 0;
        for (; symbol < 144; ++symbol)
            lengths[symbol] = 8;
        for (; symbol < 256; ++symbol)
            lengths[symbol] = 9;
        for (; symbol < 280; ++symbol)
            lengths[symbol] = 7;
        for (; symbol < 288; ++symbol)
            lengths[symbol] = 8;
        Huffman lencode, distcode;
        construct(&lencode, lengths, 288);
        for (symbol = 0; symbol < 30; ++symbol)
            lengths[symbol] = 5;
        construct(&distcode, lengths, 30);
        return codes(lencode, distcode);
    }

    bool dynamicBlock() {
        static const short order[19] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
        unsigned nlen = 0, ndist = 0, ncode = 0;
        if (!bits(5, &nlen) || !bits(5, &ndist) || !bits(4, &ncode))
            return false;
        nlen += 257;
        ndist += 1;
        ncode += 4;
        if (nlen > 286 || ndist > 30)
            return fail(QStringLiteral("too many codes"));
        short lengths[320];
        unsigned index = 0;
        for (; index < ncode; ++index) {
            unsigned value = 0;
            if (!bits(3, &value))
                return false;
            lengths[order[index]] = short(value);
        }
        for (; index < 19; ++index)
            lengths[order[index]] = 0;
        Huffman lencode, distcode;
        if (construct(&lencode, lengths, 19) != 0)
            return fail(QStringLiteral("an incomplete code set"));
        index = 0;
        while (index < nlen + ndist) {
            int symbol = 0;
            if (!decode(lencode, &symbol))
                return false;
            if (symbol < 16) {
                lengths[index++] = short(symbol);
                continue;
            }
            short length = 0;
            unsigned repeat = 0;
            if (symbol == 16) {
                if (index == 0)
                    return fail(QStringLiteral("a repeat with nothing before it"));
                length = lengths[index - 1];
                if (!bits(2, &repeat))
                    return false;
                repeat += 3;
            } else if (symbol == 17) {
                if (!bits(3, &repeat))
                    return false;
                repeat += 3;
            } else {
                if (!bits(7, &repeat))
                    return false;
                repeat += 11;
            }
            if (index + repeat > nlen + ndist)
                return fail(QStringLiteral("too many lengths"));
            while (repeat--)
                lengths[index++] = length;
        }
        if (lengths[256] == 0)
            return fail(QStringLiteral("no end of block"));
        int err = construct(&lencode, lengths, int(nlen));
        if (err < 0 || (err > 0 && int(nlen) - lencode.count[0] != 1))
            return fail(QStringLiteral("a length code that is not valid"));
        err = construct(&distcode, lengths + nlen, int(ndist));
        if (err < 0 || (err > 0 && int(ndist) - distcode.count[0] != 1))
            return fail(QStringLiteral("a distance code that is not valid"));
        return codes(lencode, distcode);
    }

    const uchar *m_in;
    size_t m_size;
    size_t m_pos = 0;
    quint64 m_bitBuf = 0;
    int m_bitCount = 0;
    int m_fd;
    qint64 m_max;
    qint64 m_total = 0;
    uchar m_window[32768] = {};
    size_t m_wpos = 0;
    std::vector<char> m_chunk;
    quint32 m_crc = 0;
    QString m_error;
};

} // namespace

bool TarExtract::gunzipToFile(const QString &gz, const QString &out, qint64 maxBytes, QString *error) {
    auto bad = [error](const QString &why) {
        if (error)
            *error = why;
        return false;
    };
    QFile input(gz);
    if (!input.open(QIODevice::ReadOnly))
        return bad(QStringLiteral("the package could not be read"));
    if (input.size() > 512LL * 1024 * 1024)
        return bad(QStringLiteral("the package is too big"));
    const QByteArray data = input.readAll();
    input.close();
    const auto *in = reinterpret_cast<const uchar *>(data.constData());
    const size_t size = size_t(data.size());
    if (size < 18 || in[0] != 0x1f || in[1] != 0x8b || in[2] != 8)
        return bad(QStringLiteral("not a gzip file"));
    const uchar flags = in[3];
    if (flags & 0xE0)
        return bad(QStringLiteral("a gzip flag that does not exist"));
    size_t pos = 10;
    if (flags & 4) { // extra field
        if (pos + 2 > size)
            return bad(QStringLiteral("the archive ends early"));
        pos += 2 + (in[pos] | (size_t(in[pos + 1]) << 8));
    }
    for (const uchar flag : {uchar(8), uchar(16)}) { // name, comment: up to a zero byte
        if (!(flags & flag))
            continue;
        while (pos < size && in[pos] != 0)
            ++pos;
        ++pos;
    }
    if (flags & 2)
        pos += 2;
    if (pos >= size)
        return bad(QStringLiteral("the archive ends early"));

    const int fd = ::open(QFile::encodeName(out).constData(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0)
        return bad(QStringLiteral("the decompressed file could not be made"));
    Inflater inflater(in + pos, size - pos, fd, maxBytes);
    const bool good = inflater.run();
    ::close(fd);
    if (!good)
        return bad(inflater.error());
    const size_t trailer = pos + inflater.pos();
    if (trailer + 8 != size)
        return bad(trailer + 8 > size ? QStringLiteral("the archive ends early") : QStringLiteral("something after the gzip stream"));
    const quint32 crc = in[trailer] | (quint32(in[trailer + 1]) << 8) | (quint32(in[trailer + 2]) << 16) | (quint32(in[trailer + 3]) << 24);
    const quint32 isize = in[trailer + 4] | (quint32(in[trailer + 5]) << 8) | (quint32(in[trailer + 6]) << 16) | (quint32(in[trailer + 7]) << 24);
    if (crc != inflater.crc() || isize != quint32(inflater.produced() & 0xFFFFFFFFLL))
        return bad(QStringLiteral("the gzip checksum is wrong"));
    return true;
}

// ---- tar ----

namespace {

struct Fail {
    QString why;
};

bool octal(const char *field, int size, qint64 *value) {
    if (static_cast<uchar>(field[0]) & 0x80) // the base-256 form of the big sizes: not in these packages
        return false;
    int i = 0;
    while (i < size && (field[i] == ' ' || field[i] == '\0'))
        ++i;
    qint64 result = 0;
    int digits = 0;
    for (; i < size && field[i] >= '0' && field[i] <= '7'; ++i, ++digits) {
        result = result * 8 + (field[i] - '0');
        if (result > (qint64(1) << 60))
            return false;
    }
    for (; i < size; ++i)
        if (field[i] != ' ' && field[i] != '\0')
            return false;
    if (digits == 0)
        return false;
    *value = result;
    return true;
}

QByteArray text(const char *field, int size) {
    return QByteArray(field, int(strnlen(field, size_t(size))));
}

// The parts of a name, or none (and `why`) when it is not one the extraction may use.
bool split(const QByteArray &raw, QStringList *parts, QString *why) {
    if (raw.isEmpty()) {
        *why = QStringLiteral("an empty name");
        return false;
    }
    if (raw.startsWith('/')) {
        *why = QStringLiteral("an absolute name");
        return false;
    }
    if (raw.contains('\\') || raw.contains('\0')) {
        *why = QStringLiteral("a name with a character that is not allowed");
        return false;
    }
    const QStringList pieces = QString::fromUtf8(raw).split('/');
    for (int i = 0; i < pieces.size(); ++i) {
        const QString &piece = pieces[i];
        if (piece == QLatin1String("..")) {
            *why = QStringLiteral("a name that goes up");
            return false;
        }
        if (piece == QLatin1String(".") || (piece.isEmpty() && i == pieces.size() - 1)) // "./" and a folder's final slash
            continue;
        if (piece.isEmpty() || piece.size() > 255) {
            *why = QStringLiteral("a name with an empty or too long part");
            return false;
        }
        *parts << piece;
    }
    if (parts->isEmpty()) {
        *why = QStringLiteral("an empty name");
        return false;
    }
    return true;
}

bool inside(const QStringList &parent, const QByteArray &target, QString *why) {
    if (target.isEmpty() || target.startsWith('/') || target.contains('\0') || target.contains('\\')) {
        *why = QStringLiteral("a link that is empty, absolute or has a character that is not allowed");
        return false;
    }
    bool named = false;
    int depth = int(parent.size()); // `parent` is the folder the link is in, from the extraction folder: at least the package's own
    for (const QString &piece : QString::fromUtf8(target).split('/')) {
        if (piece.isEmpty() || piece == QLatin1String("."))
            continue;
        if (piece == QLatin1String("..")) {
            // Above the package's folder; or up again after a name, which may itself be a link to somewhere higher.
            if (named || --depth < 1) {
                *why = QStringLiteral("a link that leaves the folder");
                return false;
            }
        } else {
            named = true;
        }
    }
    return true;
}

class Extractor {
public:
    Extractor(const QString &tar, const QString &root, const QString &top, const TarLimits &limits)
        : m_tar(tar), m_root(root), m_top(top), m_limits(limits) {}

    TarResult run() {
        TarResult result;
        if (!m_tar.open(QIODevice::ReadOnly)) {
            result.error = QStringLiteral("the archive could not be read");
            return result;
        }
        if (::mkdir(QFile::encodeName(m_root).constData(), 0700) != 0) {
            result.error = QStringLiteral("the folder could not be made");
            return result;
        }
        try {
            walk();
            result.ok = true;
        } catch (const Fail &fail) {
            result.error = fail.why;
        }
        result.entries = m_entries;
        result.bytes = m_bytes;
        return result;
    }

private:
    [[noreturn]] static void stop(const QString &why) { throw Fail{why}; }

    QByteArray block() {
        QByteArray data = m_tar.read(512);
        if (data.size() == 0)
            return {};
        if (data.size() != 512)
            stop(QStringLiteral("the archive ends early"));
        return data;
    }

    static bool zero(const QByteArray &block) {
        for (const char c : block)
            if (c != 0)
                return false;
        return true;
    }

    void skip(qint64 size) {
        const qint64 padded = (size + 511) / 512 * 512;
        if (!m_tar.seek(m_tar.pos() + padded) || m_tar.pos() > m_tar.size())
            stop(QStringLiteral("the archive ends early"));
    }

    void walk() {
        QByteArray paxPath, paxLink;
        qint64 paxSize = -1;
        for (;;) {
            const QByteArray head = block();
            if (head.isEmpty() || zero(head)) // the end: two blocks of zeros (or just the end of the file)
                break;
            // The checksum: the sum of the 512 bytes with the checksum field read as spaces.
            qint64 stored = 0;
            if (!octal(head.constData() + 148, 8, &stored))
                stop(QStringLiteral("a header with a checksum that is not a number"));
            qint64 sum = 0;
            for (int i = 0; i < 512; ++i)
                sum += (i >= 148 && i < 156) ? ' ' : static_cast<uchar>(head[i]);
            if (sum != stored)
                stop(QStringLiteral("a header with a wrong checksum"));
            if (memcmp(head.constData() + 257, "ustar", 5) != 0)
                stop(QStringLiteral("a header that is not ustar"));
            const char type = head[156];
            qint64 size = 0;
            if (!octal(head.constData() + 124, 12, &size))
                stop(QStringLiteral("a size that is not a number"));
            if (type == 'x' || type == 'g') {
                if (size > 65536)
                    stop(QStringLiteral("an extended header that is too big"));
                const QByteArray records = m_tar.read(size);
                if (records.size() != size)
                    stop(QStringLiteral("the archive ends early"));
                m_tar.seek(m_tar.pos() + ((512 - size % 512) % 512)); // the padding
                if (type == 'x')
                    readPax(records, &paxPath, &paxLink, &paxSize);
                continue;
            }
            QByteArray name = text(head.constData(), 100);
            if (memcmp(head.constData() + 257, "ustar\0", 6) == 0) { // POSIX ustar: the folder part is in `prefix`
                const QByteArray prefix = text(head.constData() + 345, 155);
                if (!prefix.isEmpty())
                    name = prefix + '/' + name;
            }
            QByteArray linkName = text(head.constData() + 157, 100);
            if (!paxPath.isEmpty())
                name = paxPath;
            if (!paxLink.isEmpty())
                linkName = paxLink;
            if (paxSize >= 0)
                size = paxSize;
            paxPath.clear();
            paxLink.clear();
            paxSize = -1;
            qint64 mode = 0;
            octal(head.constData() + 100, 8, &mode);
            entry(type, name, linkName, size, mode);
        }
        if (m_entries == 0)
            stop(QStringLiteral("an archive with nothing in it"));
    }

    static void readPax(const QByteArray &records, QByteArray *path, QByteArray *link, qint64 *size) {
        int at = 0;
        while (at < records.size()) {
            const int space = records.indexOf(' ', at);
            bool ok = false;
            const int length = space > at ? records.mid(at, space - at).toInt(&ok) : 0;
            if (!ok || length <= (space - at) + 1 || at + length > records.size() || records[at + length - 1] != '\n')
                stop(QStringLiteral("an extended header that is not well formed"));
            const QByteArray record = records.mid(space + 1, at + length - 1 - (space + 1));
            const int equals = record.indexOf('=');
            if (equals > 0) {
                const QByteArray key = record.left(equals), value = record.mid(equals + 1);
                if (key == "path")
                    *path = value;
                else if (key == "linkpath")
                    *link = value;
                else if (key == "size") {
                    bool good = false;
                    const qint64 parsed = value.toLongLong(&good);
                    if (!good || parsed < 0)
                        stop(QStringLiteral("a size that is not a number"));
                    *size = parsed;
                }
            }
            at += length;
        }
    }

    // The real folders of `parts[0 .. n-2]`, made when missing; a link or a file in the way is an error.
    QString ensureParents(const QStringList &parts) {
        QString path = m_root;
        for (int i = 0; i < parts.size() - 1; ++i) {
            path += '/' + parts[i];
            struct stat st;
            if (::lstat(QFile::encodeName(path).constData(), &st) == 0) {
                if (!S_ISDIR(st.st_mode))
                    stop(QStringLiteral("a path that goes through a link or a file"));
            } else if (::mkdir(QFile::encodeName(path).constData(), 0700) != 0) {
                stop(QStringLiteral("a folder could not be made"));
            }
        }
        return path + '/' + parts.last();
    }

    void entry(char type, const QByteArray &rawName, const QByteArray &linkName, qint64 size, qint64 mode) {
        if (++m_entries > m_limits.maxEntries)
            stop(QStringLiteral("more entries than the limit"));
        QStringList parts;
        QString why;
        if (!split(rawName, &parts, &why))
            stop(why);
        if (parts.first() != m_top)
            stop(QStringLiteral("an entry outside the package's folder"));
        switch (type) {
        case '5': {
            const QString path = ensureParents(parts);
            struct stat st;
            if (::lstat(QFile::encodeName(path).constData(), &st) == 0) {
                if (!S_ISDIR(st.st_mode))
                    stop(QStringLiteral("a folder where there is a file or a link"));
            } else if (::mkdir(QFile::encodeName(path).constData(), 0700) != 0) {
                stop(QStringLiteral("a folder could not be made"));
            }
            skip(size);
            break;
        }
        case '0':
        case '\0': {
            if (size > m_limits.maxEntryBytes || m_bytes + size > m_limits.maxTotalBytes)
                stop(QStringLiteral("more bytes than the limit"));
            const QString path = ensureParents(parts);
            const int fd = ::open(QFile::encodeName(path).constData(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
                                  (mode & 0111) ? 0700 : 0600);
            if (fd < 0)
                stop(errno == EEXIST ? QStringLiteral("a name that is there already") : QStringLiteral("a file could not be made"));
            qint64 left = size;
            while (left > 0) {
                const QByteArray piece = m_tar.read(qMin<qint64>(left, 1 << 16));
                if (piece.isEmpty()) {
                    ::close(fd);
                    stop(QStringLiteral("the archive ends early"));
                }
                size_t done = 0;
                while (done < size_t(piece.size())) {
                    const ssize_t n = ::write(fd, piece.constData() + done, size_t(piece.size()) - done);
                    if (n < 0 && errno == EINTR)
                        continue;
                    if (n <= 0) {
                        ::close(fd);
                        stop(QStringLiteral("a file could not be written"));
                    }
                    done += size_t(n);
                }
                left -= piece.size();
            }
            ::close(fd);
            m_bytes += size;
            m_tar.seek(m_tar.pos() + ((512 - size % 512) % 512));
            break;
        }
        case '2': {
            if (!inside(parts.mid(0, parts.size() - 1), linkName, &why))
                stop(why);
            const QString path = ensureParents(parts);
            if (::symlink(linkName.constData(), QFile::encodeName(path).constData()) != 0)
                stop(errno == EEXIST ? QStringLiteral("a name that is there already") : QStringLiteral("a link could not be made"));
            skip(size);
            break;
        }
        default:
            stop(QStringLiteral("an entry that is not a file, a folder or a link"));
        }
    }

    QFile m_tar;
    QString m_root;
    QString m_top;
    TarLimits m_limits;
    int m_entries = 0;
    qint64 m_bytes = 0;
};

} // namespace

TarResult TarExtract::extract(const QString &archive, const QString &root, const QString &top, const TarLimits &limits) {
    TarResult result;
    QFile probe(archive);
    if (!probe.open(QIODevice::ReadOnly)) {
        result.error = QStringLiteral("the archive could not be read");
        return result;
    }
    const QByteArray magic = probe.read(2);
    probe.close();
    QString tarPath = archive;
    QString temporary;
    if (magic.size() == 2 && static_cast<uchar>(magic[0]) == 0x1f && static_cast<uchar>(magic[1]) == 0x8b) {
        // Next to the extraction folder (the caller's own private folder), gone when this ends.
        temporary = root + QStringLiteral(".tar");
        QString why;
        if (!gunzipToFile(archive, temporary, limits.maxTotalBytes + (64LL << 20), &why)) {
            QFile::remove(temporary);
            result.error = why;
            return result;
        }
        tarPath = temporary;
    }
    result = Extractor(tarPath, root, top, limits).run();
    if (!temporary.isEmpty())
        QFile::remove(temporary);
    return result;
}

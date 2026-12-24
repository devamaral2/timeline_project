#include "filedownload.h"

#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QRegularExpression>
#include <QStorageInfo>
#include <QThread>
#include <QThreadPool>

#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace {

// lstat: never follows a link. True with the mode when there is something at `path`.
bool entry(const QString &path, struct stat *st) {
    return ::lstat(QFile::encodeName(path).constData(), st) == 0;
}

bool noSpace(int error) {
    return error == ENOSPC || error == EDQUOT || error == EFBIG;
}

} // namespace

FileDownload::FileDownload(const DownloadSpec &spec, const DownloadPolicy &policy, QObject *parent)
    : QObject(parent), m_spec(spec), m_policy(policy) {
    // Nothing of the person goes with a request: no cookie jar, no cache, no credentials asked for (an `authenticationRequired` nobody
    // answers is a 401).
    m_http.setCookieJar(nullptr);
    m_retry.setSingleShot(true);
    connect(&m_retry, &QTimer::timeout, this, [this] {
        if (m_state == State::Downloading && !m_reply)
            request();
    });
    m_hashPoll.setInterval(m_policy.progressMs);
    connect(&m_hashPoll, &QTimer::timeout, this, &FileDownload::progressed);
}

FileDownload::~FileDownload() {
    // A running check is told to end before the window's object goes (it reads a file, it holds nothing of ours).
    if (m_cancel)
        m_cancel->store(true);
    dropReply();
    closeFile();
    if (m_workerDone) {
        QElapsedTimer waited;
        waited.start();
        while (!m_workerDone->load() && waited.elapsed() < 5000)
            QThread::msleep(1);
    }
}

// ---- What is static ----

QString FileDownload::partialPath(const QString &folder, const QString &name) {
    return folder + '/' + name + QStringLiteral(".part");
}

qint64 FileDownload::partialSize(const QString &folder, const QString &name) {
    struct stat st;
    if (!entry(partialPath(folder, name), &st) || !S_ISREG(st.st_mode))
        return 0;
    return st.st_size;
}

bool FileDownload::urlAllowed(const QUrl &url, const DownloadPolicy &policy) {
    if (!url.isValid() || url.host().isEmpty() || !url.userInfo().isEmpty())
        return false;
    if (url.scheme() == QLatin1String("https"))
        return true;
    return policy.allowLoopbackHttp && url.scheme() == QLatin1String("http") && url.host() == QLatin1String("127.0.0.1");
}

qint64 FileDownload::freeBytes(const QString &folder) {
    const QStorageInfo info(folder);
    return info.isValid() && info.isReady() ? info.bytesAvailable() : -1;
}

qint64 FileDownload::free() const {
    return m_policy.freeSpace ? m_policy.freeSpace(m_spec.folder) : freeBytes(m_spec.folder);
}

// ---- Beginning ----

bool FileDownload::prepareFolder() {
    if (m_spec.folder.isEmpty() || m_spec.name.isEmpty() || m_spec.name.contains('/') || m_spec.name.contains(".."))
        return false;
    struct stat st;
    if (entry(m_spec.folder, &st)) {
        if (S_ISLNK(st.st_mode) || !S_ISDIR(st.st_mode)) // the app's own folder is never a link
            return false;
    } else if (!QDir().mkpath(m_spec.folder)) {
        return false;
    }
    return QFile::setPermissions(m_spec.folder, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
}

// A final file with no mark (a rename that was not finished, or a file that is not ours) is checked again when it has the size, and
// removed when it has not: never trusted.
void FileDownload::adoptFinal() {
    const QString final = m_spec.folder + '/' + m_spec.name;
    struct stat st;
    if (!entry(final, &st))
        return;
    const QByteArray from = QFile::encodeName(final);
    if (S_ISREG(st.st_mode) && st.st_size == m_spec.bytes && partialSize(m_spec.folder, m_spec.name) == 0 && !m_spec.markName.isEmpty()) {
        ::rename(from.constData(), QFile::encodeName(partialPath(m_spec.folder, m_spec.name)).constData());
        return;
    }
    if (S_ISDIR(st.st_mode))
        return;
    ::unlink(from.constData());
}

bool FileDownload::openPartial() {
    const QString path = partialPath(m_spec.folder, m_spec.name);
    const QByteArray encoded = QFile::encodeName(path);
    struct stat st;
    if (entry(path, &st)) {
        if (S_ISLNK(st.st_mode))
            ::unlink(encoded.constData()); // the link itself, never what it points at
        else if (!S_ISREG(st.st_mode)) {
            fail(QStringLiteral("file"), QStringLiteral("the partial file is not a plain file"), true);
            return false;
        }
    }
    m_fd = ::open(encoded.constData(), O_WRONLY | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (m_fd < 0) {
        fail(noSpace(errno) ? QStringLiteral("diskFull") : QStringLiteral("file"), QString::fromLocal8Bit(strerror(errno)), true);
        return false;
    }
    struct stat opened;
    if (::fstat(m_fd, &opened) != 0 || !S_ISREG(opened.st_mode)) {
        fail(QStringLiteral("file"), QStringLiteral("the partial file is not a plain file"), true);
        return false;
    }
    m_pos = opened.st_size;
    if (m_pos > m_spec.bytes) { // more than the catalog says: not a prefix of this file
        if (::ftruncate(m_fd, 0) != 0) {
            fail(QStringLiteral("file"), QString::fromLocal8Bit(strerror(errno)), true);
            return false;
        }
        m_pos = 0;
    }
    return true;
}

void FileDownload::start() {
    if (m_state == State::Downloading || m_state == State::Verifying)
        return;
    m_result = {};
    m_failures = 0;
    m_delayMs = m_policy.retryDelayMs;
    m_zeroTried = false;
    m_sinceCheck = 0;
    if (!urlAllowed(m_spec.url, m_policy)) {
        fail(QStringLiteral("insecure"), m_spec.url.scheme(), false);
        return;
    }
    if (m_spec.bytes <= 0 || m_spec.sha256.size() != 64 || !prepareFolder()) {
        fail(QStringLiteral("file"), QStringLiteral("the folder or the file cannot be used"), true);
        return;
    }
    adoptFinal();
    m_state = State::Downloading;
    if (!openPartial())
        return;
    const qint64 need = m_spec.bytes - m_pos + m_policy.reserveBytes;
    const qint64 available = free();
    if (available >= 0 && available < need) {
        fail(QStringLiteral("space"), {}, true, 0, need, available);
        return;
    }
    m_lastTold.start();
    emit progressed();
    if (m_pos == m_spec.bytes)
        startVerifying();
    else
        request();
}

// ---- The transfer ----

void FileDownload::request() {
    m_redirects = 0;
    m_headersDone = false;
    send(m_spec.url);
}

void FileDownload::send(const QUrl &url) {
    QNetworkRequest request(url);
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    request.setAttribute(QNetworkRequest::CookieLoadControlAttribute, QNetworkRequest::Manual);
    request.setAttribute(QNetworkRequest::CookieSaveControlAttribute, QNetworkRequest::Manual);
    request.setAttribute(QNetworkRequest::CacheLoadControlAttribute, QNetworkRequest::AlwaysNetwork);
    request.setAttribute(QNetworkRequest::CacheSaveControlAttribute, false);
    request.setRawHeader("User-Agent", "Candeia");
    // Bytes are counted and hashed as they are on the server: nothing may be decoded on the way.
    request.setRawHeader("Accept-Encoding", "identity");
    if (m_pos > 0)
        request.setRawHeader("Range", "bytes=" + QByteArray::number(m_pos) + "-");
    request.setTransferTimeout(m_policy.stallMs);
    m_attemptStart = m_pos;
    m_headersDone = false;
    QNetworkReply *reply = m_http.get(request);
    m_reply = reply;
    reply->setReadBufferSize(4 * 1024 * 1024);
    connect(reply, &QNetworkReply::metaDataChanged, this, [this, reply] { headers(reply); });
    connect(reply, &QNetworkReply::readyRead, this, [this, reply] { readData(reply); });
    connect(reply, &QNetworkReply::finished, this, [this, reply] { replyFinished(reply); });
}

void FileDownload::dropReply() {
    if (!m_reply)
        return;
    QNetworkReply *reply = m_reply;
    m_reply = nullptr;
    reply->disconnect(this);
    reply->abort();
    reply->deleteLater();
}

void FileDownload::follow(QNetworkReply *reply, const QUrl &target) {
    if (++m_redirects > m_policy.maxRedirects) {
        fail(QStringLiteral("http"), QStringLiteral("too many redirects"), false);
        return;
    }
    if (!urlAllowed(target, m_policy)) { // a redirect to http (or to an address with a password) is no redirect the app follows
        fail(QStringLiteral("insecure"), target.scheme(), false);
        return;
    }
    reply->disconnect(this);
    reply->abort();
    reply->deleteLater();
    m_reply = nullptr;
    send(target);
}

void FileDownload::headers(QNetworkReply *reply) {
    if (reply != m_reply || m_headersDone || m_state != State::Downloading)
        return;
    const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    if (status == 0)
        return;
    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
        const QByteArray location = reply->rawHeader("Location");
        if (location.isEmpty()) {
            fail(QStringLiteral("http"), QStringLiteral("a redirect with no address"), false, status);
            return;
        }
        follow(reply, reply->url().resolved(QUrl::fromEncoded(location)));
        return;
    }
    if (status == 200) {
        const QByteArray length = reply->rawHeader("Content-Length");
        bool known = false;
        const qint64 size = length.toLongLong(&known);
        if (known && size != m_spec.bytes) {
            dropReply();
            fail(QStringLiteral("size"), QString::number(size), false, status);
            return;
        }
        if (m_pos > 0) { // the server ignored the range and sends the whole file: from the start
            if (::ftruncate(m_fd, 0) != 0) {
                dropReply();
                fail(QStringLiteral("file"), QString::fromLocal8Bit(strerror(errno)), true);
                return;
            }
            m_pos = 0;
            m_attemptStart = 0;
        }
    } else if (status == 206) {
        static const QRegularExpression range(QStringLiteral("^bytes (\\d+)-(\\d+)/(\\d+|\\*)$"));
        const auto match = range.match(QString::fromLatin1(reply->rawHeader("Content-Range")).trimmed());
        const bool good = match.hasMatch() && match.captured(1).toLongLong() == m_pos
                          && match.captured(2).toLongLong() + 1 == m_spec.bytes
                          && (match.captured(3) == QLatin1String("*") || match.captured(3).toLongLong() == m_spec.bytes);
        if (!good) {
            restartFromZero(status);
            return;
        }
    } else if (status == 416) {
        restartFromZero(status);
        return;
    } else if (status == 408 || status == 429 || status >= 500) {
        retryLater(QStringLiteral("http %1").arg(status));
        return;
    } else {
        dropReply();
        fail(QStringLiteral("http"), {}, false, status);
        return;
    }
    m_headersDone = true;
}

// The server did not answer the range we asked for: start the file over, once. A second time it is the server's fault.
void FileDownload::restartFromZero(int status) {
    dropReply();
    if (m_pos == 0 || m_zeroTried) {
        fail(m_pos == 0 && status == 416 ? QStringLiteral("http") : QStringLiteral("size"), QStringLiteral("the range was not answered"), false,
             status);
        return;
    }
    m_zeroTried = true;
    if (::ftruncate(m_fd, 0) != 0) {
        fail(QStringLiteral("file"), QString::fromLocal8Bit(strerror(errno)), true);
        return;
    }
    m_pos = 0;
    emit progressed();
    request();
}

void FileDownload::readData(QNetworkReply *reply) {
    if (reply != m_reply || m_state != State::Downloading)
        return;
    if (!m_headersDone) {
        headers(reply);
        if (reply != m_reply || !m_headersDone || m_state != State::Downloading)
            return;
    }
    const QByteArray chunk = reply->readAll();
    if (chunk.isEmpty())
        return;
    const qint64 room = m_spec.bytes - m_pos;
    const qint64 take = qMin<qint64>(room, chunk.size());
    qint64 written = 0;
    while (written < take) {
        const ssize_t n = ::pwrite(m_fd, chunk.constData() + written, size_t(take - written), off_t(m_pos + written));
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0) {
            const int error = n < 0 ? errno : ENOSPC;
            m_pos += written;
            dropReply();
            fail(noSpace(error) ? QStringLiteral("diskFull") : QStringLiteral("file"), QString::fromLocal8Bit(strerror(error)), true, 0,
                 noSpace(error) ? m_spec.bytes - m_pos : 0, noSpace(error) ? qMax<qint64>(0, free()) : 0);
            return;
        }
        written += n;
    }
    m_pos += take;
    m_sinceCheck += take;
    if (chunk.size() > room) { // more than the catalog's size: never kept
        dropReply();
        fail(QStringLiteral("size"), QStringLiteral("more than %1 bytes").arg(m_spec.bytes), false);
        return;
    }
    if (m_sinceCheck >= m_policy.checkEveryBytes) {
        m_sinceCheck = 0;
        const qint64 available = free();
        if (available >= 0 && available < m_policy.reserveBytes / 4) {
            dropReply();
            fail(QStringLiteral("diskFull"), {}, true, 0, m_spec.bytes - m_pos, available);
            return;
        }
    }
    if (!m_lastTold.isValid() || m_lastTold.elapsed() >= m_policy.progressMs) {
        m_lastTold.restart();
        emit progressed();
    }
}

void FileDownload::replyFinished(QNetworkReply *reply) {
    if (reply != m_reply || m_state != State::Downloading)
        return;
    if (!m_headersDone) {
        headers(reply);
        if (reply != m_reply || m_state != State::Downloading)
            return;
        if (!m_headersDone) { // no answer at all: the connection failed
            retryLater(reply->errorString());
            return;
        }
    }
    readData(reply);
    if (reply != m_reply || m_state != State::Downloading)
        return;
    const QString why = reply->error() == QNetworkReply::NoError ? QStringLiteral("the connection ended early") : reply->errorString();
    if (m_pos == m_spec.bytes) {
        dropReply();
        startVerifying();
        return;
    }
    retryLater(why);
}

void FileDownload::retryLater(const QString &why) {
    const bool advanced = m_pos > m_attemptStart;
    dropReply();
    if (advanced) {
        m_failures = 0;
        m_delayMs = m_policy.retryDelayMs;
    }
    if (++m_failures > m_policy.maxFailures) {
        fail(QStringLiteral("network"), why, true);
        return;
    }
    m_retry.start(m_delayMs);
    m_delayMs = qMin(m_delayMs * 2, 15000);
    emit progressed();
}

// ---- The end ----

void FileDownload::closeFile() {
    if (m_fd < 0)
        return;
    ::fsync(m_fd);
    ::close(m_fd);
    m_fd = -1;
}

void FileDownload::startVerifying() {
    closeFile();
    m_state = State::Verifying;
    m_cancel = std::make_shared<std::atomic<bool>>(false);
    m_hashed = std::make_shared<std::atomic<qint64>>(0);
    m_workerDone = std::make_shared<std::atomic<bool>>(false);
    const quint64 generation = ++m_generation;
    const QString path = partialPath(m_spec.folder, m_spec.name);
    emit progressed();
    m_hashPoll.start();
    // Off the window's thread: a 12 GB file takes a minute to read.
    auto cancel = m_cancel;
    auto hashed = m_hashed;
    auto done = m_workerDone;
    QPointer<FileDownload> self(this);
    QThreadPool::globalInstance()->start([self, path, cancel, hashed, done, generation] {
        QString hex;
        QFile file(path);
        if (file.open(QIODevice::ReadOnly)) {
            QCryptographicHash hash(QCryptographicHash::Sha256);
            QByteArray buffer(1 << 20, 0);
            bool complete = true;
            for (;;) {
                if (cancel->load()) {
                    complete = false;
                    break;
                }
                const qint64 n = file.read(buffer.data(), buffer.size());
                if (n < 0) {
                    complete = false;
                    break;
                }
                if (n == 0)
                    break;
                hash.addData(QByteArrayView(buffer.constData(), n));
                hashed->fetch_add(n);
            }
            if (complete)
                hex = QString::fromLatin1(hash.result().toHex());
        }
        // The destructor waits for `done`, so the object is there until the event is queued; a queued event of a deleted one is dropped.
        if (FileDownload *target = self.data())
            QMetaObject::invokeMethod(target, [target, hex, generation] { target->verified(hex, generation); }, Qt::QueuedConnection);
        done->store(true);
    });
}

void FileDownload::verified(const QString &sha256, quint64 generation) {
    if (generation != m_generation || m_state != State::Verifying)
        return; // stopped meanwhile
    m_hashPoll.stop();
    if (sha256.isEmpty()) {
        fail(QStringLiteral("file"), QStringLiteral("the file could not be read"), true);
        return;
    }
    if (sha256 != m_spec.sha256) {
        fail(QStringLiteral("hash"), sha256, false);
        return;
    }
    complete();
}

// Only a file with the right hash gets its name; the mark comes last, so a crash in between leaves a file nobody calls ready.
void FileDownload::complete() {
    const QString partial = partialPath(m_spec.folder, m_spec.name);
    const QString final = m_spec.folder + '/' + m_spec.name;
    if (::rename(QFile::encodeName(partial).constData(), QFile::encodeName(final).constData()) != 0) {
        fail(QStringLiteral("file"), QString::fromLocal8Bit(strerror(errno)), true);
        return;
    }
    if (!m_spec.markName.isEmpty()) {
        const QString mark = m_spec.folder + '/' + m_spec.markName;
        const QByteArray temporary = QFile::encodeName(mark + QStringLiteral(".tmp"));
        ::unlink(temporary.constData());
        const int fd = ::open(temporary.constData(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
        bool written = fd >= 0;
        if (written) {
            written = ::write(fd, m_spec.markText.constData(), size_t(m_spec.markText.size())) == m_spec.markText.size() && ::fsync(fd) == 0;
            ::close(fd);
        }
        if (!written || ::rename(temporary.constData(), QFile::encodeName(mark).constData()) != 0) {
            ::unlink(temporary.constData());
            ::unlink(QFile::encodeName(final).constData()); // no mark, no file: the next try starts from nothing
            fail(QStringLiteral("file"), QStringLiteral("the mark could not be written"), false);
            return;
        }
    }
    m_state = State::Done;
    m_result = {};
    m_result.ok = true;
    emit progressed();
    emit finished();
}

void FileDownload::fail(const QString &kind, const QString &detail, bool keepsPartial, int status, qint64 needed, qint64 available) {
    dropReply();
    m_retry.stop();
    m_hashPoll.stop();
    closeFile();
    if (!keepsPartial || m_pos == 0) // an empty partial is nothing to go on from
        ::unlink(QFile::encodeName(partialPath(m_spec.folder, m_spec.name)).constData());
    m_state = State::Failed;
    m_result = {};
    m_result.kind = kind;
    m_result.detail = detail;
    m_result.status = status;
    m_result.needed = needed;
    m_result.available = available;
    m_result.keepsPartial = keepsPartial;
    emit progressed();
    emit finished();
}

void FileDownload::stop() {
    if (m_state != State::Downloading && m_state != State::Verifying)
        return;
    if (m_cancel)
        m_cancel->store(true);
    dropReply();
    m_retry.stop();
    m_hashPoll.stop();
    closeFile();
    // Unlinked even while the check still reads it: that ends with the reader's last byte.
    ::unlink(QFile::encodeName(partialPath(m_spec.folder, m_spec.name)).constData());
    m_pos = 0;
    m_state = State::Stopped;
    m_result = {};
    m_result.kind = QStringLiteral("stopped");
    emit progressed();
    emit finished();
}

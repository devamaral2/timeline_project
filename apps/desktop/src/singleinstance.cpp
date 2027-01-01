#include "singleinstance.h"

#include <QCryptographicHash>
#include <QLocalSocket>
#include <QStandardPaths>
#include <QThread>

#include "apiclient.h"

namespace {

constexpr char kShow[] = "show";
constexpr int kAnswerMs = 1000;
// The other one may have just started, and not listen yet.
constexpr int kTries = 10;
constexpr int kGapMs = 100;

} // namespace

SingleInstance::SingleInstance(const QString &socket, QObject *parent) : QObject(parent), m_socket(socket), m_lock(socket + ".lock") {
    m_lock.setStaleLockTime(0); // only a dead process loses it, however long the app stays open
    m_server.setSocketOptions(QLocalServer::UserAccessOption);
    connect(&m_server, &QLocalServer::newConnection, this, &SingleInstance::accept);
}

QString SingleInstance::socketPath(const QString &envUrl) {
    const QString folder = QStandardPaths::writableLocation(QStandardPaths::RuntimeLocation);
    if (folder.isEmpty())
        return {};
    const QString url = normaliseBaseUrl(envUrl);
    if (url.isEmpty())
        return folder + "/candeia.sock";
    const QByteArray digest = QCryptographicHash::hash(url.toUtf8(), QCryptographicHash::Sha256).toHex().left(12);
    return folder + "/candeia-" + QString::fromLatin1(digest) + ".sock";
}

SingleInstance::Role SingleInstance::claim(bool show) {
    if (m_socket.isEmpty())
        return First;
    if (!m_lock.tryLock(0)) {
        // A folder that takes no lock is not another app running.
        if (m_lock.error() != QLockFile::LockFailedError)
            return First;
        if (show)
            askToShow();
        return Second;
    }
    QLocalServer::removeServer(m_socket); // what a killed app left behind
    if (!m_server.listen(m_socket))
        qWarning("Opening Candeia again will not bring this window back: %s", qUtf8Printable(m_server.errorString()));
    return First;
}

void SingleInstance::release() {
    m_server.close();
    m_lock.unlock();
}

void SingleInstance::askToShow() {
    for (int i = 0; i < kTries; ++i) {
        QLocalSocket socket;
        socket.connectToServer(m_socket);
        if (socket.waitForConnected(kAnswerMs)) {
            socket.write(kShow);
            socket.waitForBytesWritten(kAnswerMs);
            socket.disconnectFromServer();
            return;
        }
        QThread::msleep(kGapMs);
    }
    qWarning("Candeia is running, but did not answer.");
}

void SingleInstance::accept() {
    while (QLocalSocket *socket = m_server.nextPendingConnection()) {
        connect(socket, &QLocalSocket::disconnected, socket, &QObject::deleteLater);
        const auto read = [this, socket] {
            if (socket->bytesAvailable() < qint64(sizeof(kShow) - 1))
                return;
            const bool show = socket->read(sizeof(kShow)) == kShow;
            socket->abort();
            if (show)
                emit showRequested();
        };
        connect(socket, &QLocalSocket::readyRead, this, read);
        read(); // what came with the connection
    }
}

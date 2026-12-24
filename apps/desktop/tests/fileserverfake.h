#pragma once

#include <QByteArray>
#include <QHash>
#include <QList>
#include <QObject>
#include <QPointer>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTimer>
#include <QUrl>

// The file server of the tests (ticket #531): an HTTP/1.1 server on 127.0.0.1 that serves made-up bodies and misbehaves on purpose,
// the way the real servers (Hugging Face, GitHub, their CDNs) do on a bad day. No model and no package is ever fetched from the
// internet: every download test talks to this.
class FakeFileServer : public QObject {
public:
    struct Route {
        QByteArray body;
        // A status that is not 200 (503, 404, ...): sent with no body.
        int status = 200;
        // 302 to this address (a path of this server or a whole URL).
        QString redirectTo;
        // Answers 200 with the whole file to a request with a range.
        bool ignoreRange = false;
        // Always says "range not satisfiable" to a request with a range.
        bool always416 = false;
        // Says this in Content-Range of a 206 instead of the truth.
        QByteArray contentRange;
        // Closes the connection after this many bytes of the body (-1: never), for the first `dropRequests` requests only.
        qint64 dropAfter = -1;
        int dropRequests = 1;
        // Stops sending after this many bytes and keeps the connection open (-1: never): a connection that goes silent.
        qint64 stallAfter = -1;
        // Sends the body in pieces of this many bytes, one every `pauseMs` (0: all at once).
        qint64 pieceBytes = 0;
        int pauseMs = 0;
        // No Content-Length: the body goes in chunks and the server may send more than the catalog says.
        bool chunked = false;
    };
    struct Request {
        QString path;
        QHash<QString, QByteArray> headers; // lower case names
        qint64 rangeStart = -1;
    };

    explicit FakeFileServer(QObject *parent = nullptr) : QObject(parent) {
        connect(&m_server, &QTcpServer::newConnection, this, [this] { accept(); });
        m_ok = m_server.listen(QHostAddress::LocalHost, 0);
    }
    bool ok() const { return m_ok; }
    quint16 port() const { return m_server.serverPort(); }
    QString base() const { return QStringLiteral("http://127.0.0.1:%1").arg(port()); }
    QUrl url(const QString &path) const { return QUrl(base() + path); }

    void serve(const QString &path, const Route &route) { m_routes[path] = route; }
    void serve(const QString &path, const QByteArray &body) {
        Route route;
        route.body = body;
        m_routes[path] = route;
    }
    QList<Request> requests() const { return m_requests; }
    void clearRequests() { m_requests.clear(); }
    QList<Request> requestsFor(const QString &path) const {
        QList<Request> out;
        for (const Request &request : m_requests)
            if (request.path == path)
                out << request;
        return out;
    }
    // Lets a stalled route go on (the next requests see no stall).
    void unstall(const QString &path) { m_routes[path].stallAfter = -1; }
    // The connections are cut (what a server that dies does).
    void dropAll() {
        for (QTcpSocket *socket : std::as_const(m_sockets))
            if (socket)
                socket->abort();
    }

private:
    struct Send {
        QPointer<QTcpSocket> socket;
        QByteArray body;
        qint64 sent = 0;
        qint64 limit = 0; // the bytes of the body this connection may send before it ends or goes silent
        bool drop = false;
        bool chunked = false;
        bool finish = true;
        Route route;
    };

    void accept() {
        while (QTcpSocket *socket = m_server.nextPendingConnection()) {
            m_sockets << socket;
            auto *buffer = new QByteArray;
            connect(socket, &QTcpSocket::readyRead, socket, [this, socket, buffer] {
                buffer->append(socket->readAll());
                const int end = buffer->indexOf("\r\n\r\n");
                if (end < 0)
                    return;
                const QByteArray head = buffer->left(end);
                buffer->clear();
                respond(socket, head);
            });
            connect(socket, &QTcpSocket::disconnected, socket, [buffer, socket] {
                delete buffer;
                socket->deleteLater();
            });
        }
    }

    void respond(QTcpSocket *socket, const QByteArray &head) {
        const QList<QByteArray> lines = head.split('\n');
        Request request;
        const QList<QByteArray> first = lines.value(0).trimmed().split(' ');
        request.path = QString::fromLatin1(first.value(1));
        for (int i = 1; i < lines.size(); ++i) {
            const int colon = lines[i].indexOf(':');
            if (colon > 0)
                request.headers[QString::fromLatin1(lines[i].left(colon).trimmed().toLower())] = lines[i].mid(colon + 1).trimmed();
        }
        const QByteArray range = request.headers.value("range");
        if (range.startsWith("bytes=") && range.endsWith("-"))
            request.rangeStart = range.mid(6, range.size() - 7).toLongLong();
        m_requests << request;

        if (!m_routes.contains(request.path)) {
            reply(socket, 404, {}, {});
            return;
        }
        Route route = m_routes[request.path];
        if (!route.redirectTo.isEmpty()) {
            reply(socket, 302, {{"Location", route.redirectTo.toLatin1()}}, {});
            return;
        }
        if (route.status != 200) {
            reply(socket, route.status, {}, {});
            return;
        }
        const qint64 size = route.body.size();
        qint64 start = 0;
        if (request.rangeStart >= 0 && !route.ignoreRange) {
            if (route.always416 || request.rangeStart >= size) {
                reply(socket, 416, {{"Content-Range", "bytes */" + QByteArray::number(size)}}, {});
                return;
            }
            start = request.rangeStart;
        }
        const bool partial = start > 0;
        QByteArray body = route.body.mid(start);
        QList<QPair<QByteArray, QByteArray>> headers;
        if (partial)
            headers << qMakePair(QByteArray("Content-Range"),
                                 route.contentRange.isEmpty()
                                     ? "bytes " + QByteArray::number(start) + "-" + QByteArray::number(size - 1) + "/" + QByteArray::number(size)
                                     : route.contentRange);
        if (route.chunked)
            headers << qMakePair(QByteArray("Transfer-Encoding"), QByteArray("chunked"));
        else
            headers << qMakePair(QByteArray("Content-Length"), QByteArray::number(body.size()));
        QByteArray out = partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n";
        for (const auto &header : headers)
            out += header.first + ": " + header.second + "\r\n";
        out += "Connection: close\r\n\r\n";
        socket->write(out);

        auto *send = new Send;
        send->socket = socket;
        send->body = body;
        send->route = route;
        send->chunked = route.chunked;
        send->drop = route.dropAfter >= 0 && m_dropCount[request.path]++ < route.dropRequests;
        send->limit = send->drop ? route.dropAfter : (route.stallAfter >= 0 ? route.stallAfter : body.size());
        send->finish = !send->drop && route.stallAfter < 0;
        pump(send);
    }

    void pump(Send *send) {
        if (!send->socket) {
            delete send;
            return;
        }
        const qint64 room = send->limit - send->sent;
        const qint64 piece = send->route.pieceBytes > 0 ? qMin(send->route.pieceBytes, room) : room;
        if (piece > 0) {
            const QByteArray data = send->body.mid(send->sent, piece);
            if (send->chunked)
                send->socket->write(QByteArray::number(data.size(), 16) + "\r\n" + data + "\r\n");
            else
                send->socket->write(data);
            send->sent += piece;
        }
        if (send->sent < send->limit) {
            QTimer::singleShot(qMax(1, send->route.pauseMs), send->socket.data(), [this, send] { pump(send); });
            return;
        }
        if (send->drop) {
            send->socket->flush();
            send->socket->abort();
        } else if (send->finish) {
            if (send->chunked)
                send->socket->write("0\r\n\r\n");
            send->socket->disconnectFromHost();
        } // else: it goes silent and the connection stays open
        // A stalled connection keeps its Send until the socket is gone.
        if (send->finish || send->drop) {
            delete send;
        } else {
            connect(send->socket.data(), &QObject::destroyed, this, [send] { delete send; });
        }
    }

    void reply(QTcpSocket *socket, int status, const QList<QPair<QByteArray, QByteArray>> &headers, const QByteArray &body) {
        QByteArray out = "HTTP/1.1 " + QByteArray::number(status) + " X\r\n";
        for (const auto &header : headers)
            out += header.first + ": " + header.second + "\r\n";
        out += "Content-Length: " + QByteArray::number(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
        socket->write(out);
        socket->disconnectFromHost();
    }

    QTcpServer m_server;
    bool m_ok = false;
    QHash<QString, Route> m_routes;
    QList<Request> m_requests;
    QList<QPointer<QTcpSocket>> m_sockets;
    QHash<QString, int> m_dropCount;
};

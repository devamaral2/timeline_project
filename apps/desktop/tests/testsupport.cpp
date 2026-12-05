#include "testsupport.h"

#include <QFile>
#include <QQuickItem>
#include <QTcpSocket>

namespace testsupport {

bool write(const QString &path, const QByteArray &contents) {
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

int lines(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.readAll().count('\n') : 0;
}

QQuickItem *item(QQuickItem *from, const QString &name) {
    for (auto *child : from->childItems()) {
        if (child->objectName() == name)
            return child;
        if (auto *found = item(child, name))
            return found;
    }
    return nullptr;
}

QString fakeHyprctl(const QString &directory) {
    const QString command = directory + "/hyprctl";
    write(command, "#!/bin/bash\necho >> '" + directory.toUtf8() + "/calls'\ncat '" + directory.toUtf8()
                       + "/response.json'\n");
    QFile::setPermissions(command, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return command;
}

HttpStub::HttpStub(QObject *parent) : QObject(parent) {
    m_server.listen(QHostAddress::LocalHost, 0);
    connect(&m_server, &QTcpServer::newConnection, this, &HttpStub::accept);
}

QString HttpStub::url() const {
    return "http://127.0.0.1:" + QString::number(m_server.serverPort());
}

QList<HttpStub::Request> HttpStub::requestsTo(const QByteArray &path) const {
    QList<Request> found;
    for (const Request &request : m_requests)
        if (request.path == path)
            found << request;
    return found;
}

void HttpStub::accept() {
    while (QTcpSocket *socket = m_server.nextPendingConnection()) {
        connect(socket, &QTcpSocket::readyRead, this, [this, socket] { read(socket); });
        connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
    }
}

void HttpStub::read(QTcpSocket *socket) {
    QByteArray data = socket->property("buffer").toByteArray() + socket->readAll();
    const int end = int(data.indexOf("\r\n\r\n"));
    if (end < 0) {
        socket->setProperty("buffer", data);
        return;
    }
    const QList<QByteArray> head = data.left(end).split('\n');
    Request request;
    const QList<QByteArray> first = head.first().trimmed().split(' ');
    request.method = first.value(0);
    request.path = first.value(1);
    for (int i = 1; i < head.size(); ++i) {
        const int colon = int(head[i].indexOf(':'));
        if (colon > 0)
            request.headers.insert(head[i].left(colon).trimmed().toLower(), head[i].mid(colon + 1).trimmed());
    }
    const int length = request.headers.value("content-length", "0").toInt();
    if (data.size() - end - 4 < length) {
        socket->setProperty("buffer", data);
        return;
    }
    request.body = data.mid(end + 4, length);
    socket->setProperty("buffer", QByteArray());
    m_requests << request;

    const Response response = m_handler ? m_handler(request) : Response{404, {}, {}};
    QByteArray out = "HTTP/1.1 " + QByteArray::number(response.status) + " X\r\nConnection: close\r\n"
                     "Content-Type: application/json\r\nContent-Length: " + QByteArray::number(response.body.size())
                     + "\r\n";
    for (auto it = response.headers.begin(); it != response.headers.end(); ++it)
        out += it.key() + ": " + it.value() + "\r\n";
    socket->write(out + "\r\n" + response.body);
    socket->disconnectFromHost();
}

} // namespace testsupport

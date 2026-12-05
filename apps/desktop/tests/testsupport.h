#pragma once

// Shared by every tests/*_tests.cpp. A ticket adds helpers at the end of its
// section and never edits another ticket's test file.

#include <QByteArray>
#include <QHash>
#include <QList>
#include <QObject>
#include <QString>
#include <QTcpServer>
#include <functional>

class QQuickItem;

namespace testsupport {

bool write(const QString &path, const QByteArray &contents);
int lines(const QString &path);

// The window's item with this objectName. What a Repeater, ListView or Loader
// makes isn't a QObject child of the window, so findChild never finds it; walk
// the items instead. Popups aren't items: find those with findChild.
QQuickItem *item(QQuickItem *from, const QString &name);

// A hyprctl that answers with response.json beside it and counts its calls.
QString fakeHyprctl(const QString &directory);

// A tiny HTTP server on a loopback port, for testing what a client sends and
// how it reads canned answers. It never talks to anything real.
class HttpStub : public QObject {
    Q_OBJECT

public:
    struct Request {
        QByteArray method;
        QByteArray path; // with the query string
        QHash<QByteArray, QByteArray> headers; // names in lower case
        QByteArray body;
    };
    struct Response {
        int status = 200;
        QByteArray body;
        QHash<QByteArray, QByteArray> headers;
    };
    using Handler = std::function<Response(const Request &)>;

    explicit HttpStub(QObject *parent = nullptr);
    QString url() const; // http://127.0.0.1:<port>
    void setHandler(Handler handler) { m_handler = std::move(handler); }
    const QList<Request> &requests() const { return m_requests; }
    // Requests to this path, in arrival order.
    QList<Request> requestsTo(const QByteArray &path) const;
    // Stops listening, so the next connection is refused.
    void close() { m_server.close(); }

private:
    void accept();
    void read(QTcpSocket *socket);

    QTcpServer m_server;
    Handler m_handler;
    QList<Request> m_requests;
};

} // namespace testsupport

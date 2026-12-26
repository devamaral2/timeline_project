#include "appengine.h"

#include <QNetworkAccessManager>
#include <QNetworkRequest>
#include <QQmlContext>
#include <QQmlNetworkAccessManagerFactory>

#include "brandmarks.h"

namespace {

class OfflineNetwork : public QNetworkAccessManager {
public:
    using QNetworkAccessManager::QNetworkAccessManager;

protected:
    QNetworkReply *createRequest(Operation operation, const QNetworkRequest &request, QIODevice *body) override {
        if (request.url().scheme() == "data")
            return QNetworkAccessManager::createRequest(operation, request, body);
        // An empty address fails at once, with nothing looked up or sent.
        return QNetworkAccessManager::createRequest(GetOperation, QNetworkRequest(), nullptr);
    }
};

// Called from the engine's own threads too (the image reader), so it keeps no state.
class OfflineNetworkFactory : public QQmlNetworkAccessManagerFactory {
public:
    QNetworkAccessManager *create(QObject *parent) override { return new OfflineNetwork(parent); }
};

} // namespace

AppEngine::AppEngine(QObject *parent) : QQmlApplicationEngine(parent) {
    // One for the whole run: the engine keeps the pointer for as long as it and its threads live.
    static OfflineNetworkFactory factory;
    setNetworkAccessManagerFactory(&factory);
    addImageProvider(QStringLiteral("marks"), new BrandMarkProvider); // the engine deletes it
    rootContext()->setContextProperty(QStringLiteral("brandMarks"), new BrandMarks(this));
}

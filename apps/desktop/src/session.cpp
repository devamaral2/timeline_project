#include "session.h"

#include <QCoreApplication>
#include <QUrl>

QString Session::accountKey() const {
    return QString::fromLatin1(QUrl::toPercentEncoding(baseUrl() + '|' + userId()));
}

Session::Session(ApiClient *api, SessionStore *store, QSettings *settings, const QString &envUrl, QObject *parent)
    : QObject(parent), m_api(api), m_store(store), m_settings(settings) {
    QString url = normaliseBaseUrl(envUrl);
    if (url.isEmpty())
        url = normaliseBaseUrl(m_settings->value("server/url").toString());
    if (url.isEmpty())
        url = kDefaultUrl;
    m_api->setBaseUrl(url);

    // The refresh token is spent the moment it is used, so a renewed pair goes
    // to the store before the waiting calls are retried.
    m_api->setRenewalSink([this](const SessionRecord &renewed, std::function<void()> proceed) {
        m_record = renewed;
        m_store->save(renewed, [this, proceed](bool ok, const QString &) {
            setKeyringWarning(!ok);
            proceed();
        });
    });
    connect(m_api, &ApiClient::sessionExpired, this, [this] {
        m_store->clear(baseUrl(), [](bool, const QString &) {});
        signedOut();
        setError("expired");
    });
}

QString Session::errorMessage() const {
    if (m_errorCode == "insecure")
        return tr("Use an https address: plain http is accepted only on this computer (localhost, 127.0.0.1 or ::1)");
    if (m_errorCode == "invalid")
        return tr("Wrong e-mail or password");
    if (m_errorCode == "rateLimited")
        return tr("Try again in %1 s").arg(m_retryAfter);
    if (m_errorCode == "unavailable")
        return tr("Server unavailable");
    if (m_errorCode == "expired")
        return tr("Your session ended. Sign in again");
    return {};
}

void Session::setState(const QString &state) {
    if (state == m_state)
        return;
    m_state = state;
    emit stateChanged();
}

void Session::setError(const QString &code, int retryAfter) {
    if (code == m_errorCode && retryAfter == m_retryAfter)
        return;
    m_errorCode = code;
    m_retryAfter = retryAfter;
    emit errorChanged();
}

void Session::setKeyringWarning(bool warning) {
    if (warning == m_keyringWarning)
        return;
    m_keyringWarning = warning;
    emit keyringChanged();
}

bool Session::setBaseUrl(const QString &url) {
    const QString clean = normaliseBaseUrl(url);
    // The session belongs to a server: it cannot move to another one.
    if (clean.isEmpty() || m_state == "signedIn" || m_state == "signingIn")
        return true;
    if (!serverUrlAllowed(clean)) {
        setError("insecure");
        return false;
    }
    if (m_errorCode == "insecure")
        setError({});
    if (clean != baseUrl()) {
        m_api->setBaseUrl(clean);
        m_settings->setValue("server/url", clean);
        m_settings->sync();
        emit baseUrlChanged();
    }
    return true;
}

void Session::signedIn(const SessionRecord &record) {
    m_record = record;
    setError({});
    setState("signedIn");
    emit userChanged();
}

void Session::signedOut() {
    m_record = SessionRecord();
    setState("signedOut");
    emit userChanged();
}

// An address that came from CANDEIA_URL or from the settings may be refused: nothing stored is read for it.
bool Session::refused() {
    if (serverUrlAllowed(baseUrl()))
        return false;
    signedOut();
    setError("insecure");
    return true;
}

void Session::restore() {
    if (refused())
        return;
    setState("restoring");
    m_store->load(baseUrl(), [this](const SessionStore::LoadResult &result) {
        setKeyringWarning(!result.ok);
        if (result.ok && result.record.isValid()) {
            m_api->setSession(result.record);
            signedIn(result.record);
        } else {
            signedOut();
        }
    });
}

void Session::login(const QString &email, const QString &password) {
    if (m_state == "signingIn" || m_state == "signedIn")
        return;
    if (refused())
        return;
    setError({});
    setState("signingIn");
    m_api->login(email.trimmed(), password, [this](const ApiReply<SessionRecord> &reply) {
        if (!reply.ok()) {
            signedOut();
            const auto kind = reply.error.kind;
            if (kind == ApiError::Unauthorized)
                setError("invalid");
            else if (kind == ApiError::RateLimited)
                setError("rateLimited", reply.error.retryAfterSeconds);
            else
                setError("unavailable");
            return;
        }
        signedIn(reply.value);
        m_store->save(reply.value, [this](bool ok, const QString &) { setKeyringWarning(!ok); });
    });
}

void Session::logout() {
    const QString url = baseUrl();
    m_api->logout([this, url](const ApiReply<Unit> &) {
        m_store->clear(url, [](bool, const QString &) {});
        signedOut();
    });
}

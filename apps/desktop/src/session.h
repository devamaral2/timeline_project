#pragma once

#include <QObject>
#include <QSettings>

#include "apiclient.h"
#include "sessionstore.h"

// The sign-in state machine the window shows. `state` is one of
//   restoring  (reading the keyring at startup)
//   signedOut  (the login view)
//   signingIn  (a login is running)
//   signedIn   (the app)
// Errors are kept as a code and turned into text when read, so a language
// switch re-translates them (connect Translator::changed to retranslate()).
class Session : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY stateChanged)
    Q_PROPERTY(QString errorCode READ errorCode NOTIFY errorChanged)
    Q_PROPERTY(QString errorMessage READ errorMessage NOTIFY errorChanged)
    Q_PROPERTY(int retryAfter READ retryAfter NOTIFY errorChanged)
    Q_PROPERTY(bool keyringWarning READ keyringWarning NOTIFY keyringChanged)
    Q_PROPERTY(QString userId READ userId NOTIFY userChanged)
    Q_PROPERTY(QString email READ email NOTIFY userChanged)
    Q_PROPERTY(QString name READ name NOTIFY userChanged)
    Q_PROPERTY(QString baseUrl READ baseUrl WRITE setBaseUrl NOTIFY baseUrlChanged)

public:
    // Where an unconfigured app looks: the main checkout's auth gateway.
    static constexpr const char *kDefaultUrl = "http://127.0.0.1:3002";

    // The server address is `envUrl` (CANDEIA_URL) when given, else the last
    // one used (kept in `settings`), else kDefaultUrl.
    Session(ApiClient *api, SessionStore *store, QSettings *settings, const QString &envUrl = {},
            QObject *parent = nullptr);

    QString state() const { return m_state; }
    QString errorCode() const { return m_errorCode; }
    QString errorMessage() const;
    int retryAfter() const { return m_retryAfter; }
    bool keyringWarning() const { return m_keyringWarning; }
    QString userId() const { return m_record.userId; }
    QString email() const { return m_record.email; }
    QString name() const { return m_record.name; }
    QString baseUrl() const { return m_api->baseUrl(); }
    // The server and the user together, safe to use in a settings key: what a thing kept only for
    // this account (the last project of the new chat, the folders linked to projects) is stored under.
    QString accountKey() const;
    // False when the address is refused (see serverUrlAllowed): nothing changes and errorCode says
    // "insecure". While signed in or signing in the server does not change.
    Q_INVOKABLE bool setBaseUrl(const QString &url);

    // Reads the stored session, without asking the server: a stale token shows
    // on the first call and is renewed then.
    Q_INVOKABLE void restore();
    Q_INVOKABLE void login(const QString &email, const QString &password);
    Q_INVOKABLE void logout();
    // Wire to Translator::changed: the error text is rebuilt in the new language.
    void retranslate() { emit errorChanged(); }

signals:
    void stateChanged();
    void errorChanged();
    void keyringChanged();
    void userChanged();
    void baseUrlChanged();

private:
    // Signs out with "insecure" when the address in use is refused.
    bool refused();
    void setState(const QString &state);
    void setError(const QString &code, int retryAfter = 0);
    void setKeyringWarning(bool warning);
    void signedIn(const SessionRecord &record);
    void signedOut();

    ApiClient *m_api;
    SessionStore *m_store;
    QSettings *m_settings;
    QString m_state = "restoring";
    QString m_errorCode;
    int m_retryAfter = 0;
    bool m_keyringWarning = false;
    SessionRecord m_record;
};

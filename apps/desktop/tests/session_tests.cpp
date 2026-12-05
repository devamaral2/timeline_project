#include <QSettings>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "fakeapiclient.h"
#include "session.h"
#include "sessionstore.h"

namespace {

const char *kBase = "http://fake.invalid";

SessionRecord stored(const QString &base = kBase) {
    return {"stored-access", "stored-refresh", "01STORED", "me@x.io", "Me", base};
}

// A Session on a fake server and an in-memory store, with its own settings file.
struct Rig {
    QTemporaryDir dir;
    FakeApiClient api{kBase};
    MemorySessionStore store;
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};
    Session session;

    explicit Rig(const QString &envUrl = kBase) : session(&api, &store, &settings, envUrl) {
        api.setAccount({"01USER", "me@x.io", "Me"}, "right");
    }
    void signIn(const QString &password = "right") {
        session.login("me@x.io", password);
    }
};

} // namespace

class SessionTests : public QObject {
    Q_OBJECT

private slots:
    void restoreSignsInFromTheStoreWithoutAskingTheServer() {
        Rig rig;
        rig.store.put(stored());
        QCOMPARE(rig.session.state(), QString("restoring"));
        rig.session.restore();
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        QCOMPARE(rig.session.userId(), QString("01STORED"));
        QCOMPARE(rig.session.name(), QString("Me"));
        QCOMPARE(rig.api.session(), stored());
        // A stale token is found on the first call, not at startup.
        QCOMPARE(rig.api.calls().size(), 0);
    }

    void restoreWithNothingStoredAsksForALogin() {
        Rig rig;
        rig.session.restore();
        QTRY_COMPARE(rig.session.state(), QString("signedOut"));
        QVERIFY(!rig.session.keyringWarning());
        QVERIFY(rig.session.errorCode().isEmpty());
    }

    void anUnreachableKeyringIsSaidSoButDoesNotBlock() {
        Rig rig;
        rig.store.setUnavailable("no Secret Service");
        rig.session.restore();
        QTRY_COMPARE(rig.session.state(), QString("signedOut"));
        QVERIFY(rig.session.keyringWarning());
    }

    void loginKeepsTheSessionInTheStore() {
        Rig rig;
        QSignalSpy states(&rig.session, &Session::stateChanged);
        rig.signIn();
        QCOMPARE(rig.session.state(), QString("signingIn"));
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        QCOMPARE(rig.session.userId(), QString("01USER"));
        QCOMPARE(rig.session.email(), QString("me@x.io"));
        QTRY_VERIFY(rig.store.stored(kBase).isValid());
        QCOMPARE(rig.store.stored(kBase).userId, QString("01USER"));
        QCOMPARE(states.count(), 2);
        QVERIFY(rig.session.errorCode().isEmpty());
    }

    void wrongCredentialsAreSaidInTheWindow() {
        Rig rig;
        rig.signIn("wrong");
        QTRY_COMPARE(rig.session.state(), QString("signedOut"));
        QCOMPARE(rig.session.errorCode(), QString("invalid"));
        QCOMPARE(rig.session.errorMessage(), QString("Wrong e-mail or password"));
        QVERIFY(!rig.store.stored(kBase).isValid());
    }

    void aRateLimitSaysHowLong() {
        Rig rig;
        rig.api.failNext("login", {ApiError::RateLimited, 429, 37, {}});
        rig.signIn();
        QTRY_COMPARE(rig.session.errorCode(), QString("rateLimited"));
        QCOMPARE(rig.session.errorMessage(), QString("Try again in 37 s"));
        QCOMPARE(rig.session.retryAfter(), 37);
    }

    void aDownServerIsSaidToo() {
        Rig rig;
        rig.api.failNext("login", {ApiError::Network, 0, 0, "Connection refused"});
        rig.signIn();
        QTRY_COMPARE(rig.session.errorCode(), QString("unavailable"));
        QCOMPARE(rig.session.errorMessage(), QString("Server unavailable"));
        QCOMPARE(rig.session.state(), QString("signedOut"));
    }

    void aSecondLoginWhileOneRunsIsIgnored() {
        Rig rig;
        rig.api.holdReplies(true);
        rig.signIn();
        rig.signIn();
        QCOMPARE(rig.api.callCount("login"), 1);
        rig.api.holdReplies(false);
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
    }

    void aKeyringThatFailsOnSaveKeepsTheSessionInMemory() {
        Rig rig;
        rig.store.setUnavailable("locked");
        rig.signIn();
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        QTRY_VERIFY(rig.session.keyringWarning());
    }

    void logoutForgetsEverything() {
        Rig rig;
        rig.signIn();
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        QTRY_VERIFY(rig.store.stored(kBase).isValid());
        rig.session.logout();
        QTRY_COMPARE(rig.session.state(), QString("signedOut"));
        QTRY_VERIFY(!rig.store.stored(kBase).isValid());
        QCOMPARE(rig.api.callCount("logout"), 1);
        QVERIFY(rig.session.userId().isEmpty());
    }

    void aRefusedRefreshSignsOutWithAMessage() {
        Rig rig;
        rig.store.put(stored());
        rig.session.restore();
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        rig.api.simulateExpiry();
        QCOMPARE(rig.session.state(), QString("signedOut"));
        QCOMPARE(rig.session.errorCode(), QString("expired"));
        QTRY_VERIFY(!rig.store.stored(kBase).isValid());
    }

    void aRenewedPairIsStoredBeforeTheCallIsRetried() {
        Rig rig;
        rig.store.put(stored());
        rig.session.restore();
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        rig.api.simulateRenewal("fresh-access", "fresh-refresh");
        QTRY_COMPARE(rig.store.stored(kBase).refreshToken, QString("fresh-refresh"));
        QCOMPARE(rig.store.stored(kBase).userId, QString("01STORED"));
    }

    void theServerAddressComesFromTheEnvironmentThenTheLastOneUsedThenTheDefault() {
        QTemporaryDir dir;
        const QString file = dir.filePath("settings.ini");
        FakeApiClient api;
        MemorySessionStore store;
        {
            QSettings settings(file, QSettings::IniFormat);
            Session first(&api, &store, &settings);
            QCOMPARE(first.baseUrl(), QString(Session::kDefaultUrl));
            first.setBaseUrl("  localhost:3012/ ");
            QCOMPARE(first.baseUrl(), QString("http://localhost:3012"));
            QCOMPARE(api.baseUrl(), QString("http://localhost:3012"));
        }
        QSettings settings(file, QSettings::IniFormat);
        Session second(&api, &store, &settings);
        QCOMPARE(second.baseUrl(), QString("http://localhost:3012"));
        Session third(&api, &store, &settings, "https://auth.example.com/");
        QCOMPARE(third.baseUrl(), QString("https://auth.example.com"));
    }

    void theServerCannotBeChangedWhileSignedIn() {
        Rig rig;
        rig.store.put(stored());
        rig.session.setBaseUrl(kBase);
        rig.session.restore();
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        rig.session.setBaseUrl("http://elsewhere");
        QCOMPARE(rig.session.baseUrl(), QString(kBase));
    }

    void restoreLooksUpTheSessionOfTheChosenServer() {
        Rig rig;
        rig.store.put(stored("http://other.invalid"));
        rig.session.setBaseUrl("http://other.invalid");
        rig.session.restore();
        QTRY_COMPARE(rig.session.state(), QString("signedIn"));
        QCOMPARE(rig.api.baseUrl(), QString("http://other.invalid"));
    }
};

QTEST_MAIN(SessionTests)
#include "session_tests.moc"

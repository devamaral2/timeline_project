#include <QCryptographicHash>
#include <QFile>
#include <QTemporaryDir>
#include <QtTest>
#include <optional>

#include "sessionstore.h"
#include "testsupport.h"

using testsupport::write;

namespace {

// A `secret-tool` that keeps secrets as files beside it and logs its argv, so
// the real keyring is never touched.
QString fakeSecretTool(const QString &directory) {
    const QString command = directory + "/secret-tool";
    write(command, R"sh(#!/bin/bash
dir="$(dirname "$0")"
echo "$@" >> "$dir/argv"
[ -f "$dir/broken" ] && { echo "Cannot autolaunch D-Bus without X11 \$DISPLAY" >&2; exit 1; }
url="${@: -1}"
file="$dir/secret-$(printf %s "$url" | md5sum | cut -c1-10)"
case "$1" in
  store) cat > "$file" ;;
  lookup) [ -f "$file" ] && cat "$file" || exit 1 ;;
  clear) rm -f "$file" ;;
esac
)sh");
    QFile::setPermissions(command, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return command;
}

SessionRecord record(const QString &url, const QString &access = "access-secret") {
    return {access, "refresh-secret", "01USER", "me@x.io", "Me", url};
}

} // namespace

class SessionStoreTests : public QObject {
    Q_OBJECT

private slots:
    void aSessionSurvivesAndNeverTouchesTheCommandLine() {
        QTemporaryDir dir;
        SecretToolSessionStore store(fakeSecretTool(dir.path()));
        std::optional<bool> saved;
        store.save(record("http://127.0.0.1:3002"), [&](bool ok, const QString &) { saved = ok; });
        QTRY_VERIFY(saved.has_value());
        QVERIFY(*saved);

        std::optional<SessionStore::LoadResult> loaded;
        store.load("http://127.0.0.1:3002", [&](const SessionStore::LoadResult &r) { loaded = r; });
        QTRY_VERIFY(loaded.has_value());
        QVERIFY(loaded->ok);
        QCOMPARE(loaded->record, record("http://127.0.0.1:3002"));

        QFile argv(dir.filePath("argv"));
        QVERIFY(argv.open(QIODevice::ReadOnly));
        const QByteArray all = argv.readAll();
        QVERIFY(!all.contains("access-secret"));
        QVERIFY(!all.contains("refresh-secret"));
        QVERIFY(all.contains("service candeia base-url http://127.0.0.1:3002"));
    }

    void eachServerKeepsItsOwnSession() {
        QTemporaryDir dir;
        SecretToolSessionStore store(fakeSecretTool(dir.path()));
        int saves = 0;
        store.save(record("http://a"), [&](bool, const QString &) { ++saves; });
        store.save(record("http://b", "other"), [&](bool, const QString &) { ++saves; });
        QTRY_COMPARE(saves, 2);
        std::optional<SessionStore::LoadResult> loaded;
        store.load("http://b", [&](const SessionStore::LoadResult &r) { loaded = r; });
        QTRY_VERIFY(loaded.has_value());
        QCOMPARE(loaded->record.accessToken, QString("other"));
    }

    void nothingStoredIsNotAnError() {
        QTemporaryDir dir;
        SecretToolSessionStore store(fakeSecretTool(dir.path()));
        std::optional<SessionStore::LoadResult> loaded;
        store.load("http://nobody", [&](const SessionStore::LoadResult &r) { loaded = r; });
        QTRY_VERIFY(loaded.has_value());
        QVERIFY(loaded->ok);
        QVERIFY(!loaded->record.isValid());
    }

    void clearForgetsTheSession() {
        QTemporaryDir dir;
        SecretToolSessionStore store(fakeSecretTool(dir.path()));
        int steps = 0;
        store.save(record("http://a"), [&](bool, const QString &) { ++steps; });
        QTRY_COMPARE(steps, 1);
        std::optional<bool> cleared;
        store.clear("http://a", [&](bool ok, const QString &) { cleared = ok; });
        QTRY_VERIFY(cleared.has_value());
        QVERIFY(*cleared);
        std::optional<SessionStore::LoadResult> loaded;
        store.load("http://a", [&](const SessionStore::LoadResult &r) { loaded = r; });
        QTRY_VERIFY(loaded.has_value());
        QVERIFY(!loaded->record.isValid());
    }

    void aKeyringThatCannotBeReachedIsReported() {
        QTemporaryDir dir;
        QVERIFY(write(dir.filePath("broken"), "x"));
        SecretToolSessionStore store(fakeSecretTool(dir.path()));
        std::optional<SessionStore::LoadResult> loaded;
        store.load("http://a", [&](const SessionStore::LoadResult &r) { loaded = r; });
        QTRY_VERIFY(loaded.has_value());
        QVERIFY(!loaded->ok);
        QVERIFY(loaded->error.contains("D-Bus"));
        std::optional<bool> saved;
        store.save(record("http://a"), [&](bool ok, const QString &) { saved = ok; });
        QTRY_VERIFY(saved.has_value());
        QVERIFY(!*saved);
    }

    void aMissingToolIsReported() {
        SecretToolSessionStore store("/nonexistent/secret-tool");
        std::optional<SessionStore::LoadResult> loaded;
        store.load("http://a", [&](const SessionStore::LoadResult &r) { loaded = r; });
        QTRY_VERIFY(loaded.has_value());
        QVERIFY(!loaded->ok);
        QVERIFY(!loaded->error.isEmpty());
    }
};

QTEST_MAIN(SessionStoreTests)
#include "sessionstore_tests.moc"

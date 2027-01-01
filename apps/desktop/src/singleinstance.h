#pragma once

#include <QLocalServer>
#include <QLockFile>
#include <QObject>

// One Candeia per person and session (ADR 0101): it stays running with the window closed, so opening it again has to bring
// that window back, not start a second app.
//
// A lock file says which one is the app (a lock left by a killed app is taken over), and a local socket beside it, both in the
// person's own runtime folder ($XDG_RUNTIME_DIR, 0700), carries one word, `show`: whoever writes to it can only bring the window
// to the front, never pass a server, a path or a command.
class SingleInstance : public QObject {
    Q_OBJECT

public:
    enum Role {
        First, // this process is the app
        Second // another one is running, and was told to show itself when asked
    };

    // `socket` is an absolute path (see socketPath). Empty: there is no safe folder for it, and every process is First.
    explicit SingleInstance(const QString &socket, QObject *parent = nullptr);

    // `$XDG_RUNTIME_DIR/candeia.sock`, or one of its own for each server given by CANDEIA_URL: a run against another server is
    // another app, not the installed one brought to the front. Empty without a runtime folder.
    static QString socketPath(const QString &envUrl);

    // `show`: when another one is running, ask it to show its window.
    Role claim(bool show);
    // Lets the next process be the first, before this one ends.
    void release();

signals:
    void showRequested();

private:
    void askToShow();
    void accept();

    QString m_socket;
    QLockFile m_lock;
    QLocalServer m_server;
};

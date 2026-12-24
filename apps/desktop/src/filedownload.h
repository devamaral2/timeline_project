#pragma once

#include <QByteArray>
#include <QElapsedTimer>
#include <QNetworkAccessManager>
#include <QObject>
#include <QPointer>
#include <QString>
#include <QTimer>
#include <QUrl>
#include <atomic>
#include <functional>
#include <memory>

class QNetworkReply;

// One file downloaded safely (spec #524, ticket #531, ADR 0091): the model files and the llama.cpp package use it, so there is ONE
// downloader and ONE set of rules. A download is of a fixed URL for a file whose size and sha256 are known beforehand, and ends only
// when both match.
//
//  - https only, and a redirect only to https (at most 5 hops). No address with a user name or password, no cookie sent or kept, no
//    credential and no header that says who the person is (the only ones are a fixed User-Agent, Accept-Encoding: identity and Range).
//  - The partial is `<name>.part` in the file's own folder, opened without following a link, and never grows past the size the catalog
//    says: a server that sends more is cut off and the partial is deleted.
//  - It goes on from where it stopped (`Range`) after a drop, after the app was closed and after "try again". A server that ignores the
//    range (200) starts over from zero; one that answers 416 starts over once.
//  - Free space is checked before it starts (discounting the partial) and while it runs; a full disk has its own result.
//  - The sha256 is checked off the window's thread, and only then is the partial renamed to its final name and the mark written.
//    A wrong hash deletes the file.
//  - Stopping deletes the partial. A drop, a full disk and closing the app keep it.
struct DownloadSpec {
    QUrl url;
    // The file's own folder, which the app made; and the name the file has when it is ready.
    QString folder;
    QString name;
    // The exact size and the sha256 (lower case hex) it must have.
    qint64 bytes = 0;
    QString sha256;
    // A file written beside it, after the rename, that says it was checked (the model's `.verified`); empty: none.
    QString markName;
    QByteArray markText;
};

struct DownloadPolicy {
    // For the tests only: plain http to 127.0.0.1. The app never sets it (nothing in main.cpp does), and a redirect to anything that is
    // not https is refused even then, but to the loopback.
    bool allowLoopbackHttp = false;
    // What stays free on the disk after the file, and below which a running download stops (a full disk takes the system down with it).
    qint64 reserveBytes = 256LL * 1024 * 1024;
    // The free bytes of the disk that has this folder; -1 when unknown. The tests replace it.
    std::function<qint64(const QString &)> freeSpace;
    // How long a failed attempt waits before the next one (it doubles, up to 15 s), how many in a row without a byte of progress are
    // made before giving up, how long a connection may stay silent and how many redirects are followed.
    int retryDelayMs = 1500;
    int maxFailures = 6;
    int stallMs = 30000;
    int maxRedirects = 5;
    // How often the progress is told, and how many bytes are written between two looks at the free space.
    int progressMs = 150;
    qint64 checkEveryBytes = 16LL * 1024 * 1024;
};

struct DownloadResult {
    bool ok = false;
    // When not ok: `insecure` (an address that is not https), `space` (not enough room to start), `diskFull` (it filled up on the way),
    // `network` (the connection kept failing), `http` (the server said no; `status`), `size` (the server's size is not the catalog's),
    // `hash` (the file is not the one the catalog names), `file` (the folder or the file could not be used) and `stopped`.
    QString kind;
    QString detail;
    int status = 0;
    // For `space` and `diskFull`: what was needed and what was free, in bytes.
    qint64 needed = 0;
    qint64 available = 0;
    // A failure that keeps the partial, so trying again goes on from it.
    bool keepsPartial = false;
};

class FileDownload : public QObject {
    Q_OBJECT

public:
    enum class State { Idle, Downloading, Verifying, Done, Failed, Stopped };

    FileDownload(const DownloadSpec &spec, const DownloadPolicy &policy, QObject *parent = nullptr);
    ~FileDownload() override;

    // Begins (or goes on from the partial). Everything that can be told at once is told by `finished`, never by a return.
    void start();
    // The person stopped it: the partial is deleted.
    void stop();

    State state() const { return m_state; }
    bool active() const { return m_state == State::Downloading || m_state == State::Verifying; }
    // Of the whole file: what is on disk now (partial included), and what the checking has read.
    qint64 doneBytes() const { return m_pos; }
    qint64 totalBytes() const { return m_spec.bytes; }
    qint64 verifiedBytes() const { return m_hashed ? m_hashed->load() : 0; }
    DownloadResult result() const { return m_result; }
    const DownloadSpec &spec() const { return m_spec; }

    // `<name>.part` of a folder, and what is in it (0 when nothing, or not a plain file).
    static QString partialPath(const QString &folder, const QString &name);
    static qint64 partialSize(const QString &folder, const QString &name);
    static bool urlAllowed(const QUrl &url, const DownloadPolicy &policy);
    // The free bytes of the disk of `folder` (Qt's storage info).
    static qint64 freeBytes(const QString &folder);

signals:
    void progressed();
    void finished();

private:
    void request();
    void send(const QUrl &url);
    void headers(QNetworkReply *reply);
    void readData(QNetworkReply *reply);
    void replyFinished(QNetworkReply *reply);
    void follow(QNetworkReply *reply, const QUrl &target);
    void retryLater(const QString &why);
    void restartFromZero(int status);
    void startVerifying();
    void verified(const QString &sha256, quint64 generation);
    void complete();
    void fail(const QString &kind, const QString &detail, bool keepsPartial, int status = 0, qint64 needed = 0, qint64 available = 0);
    void closeFile();
    void dropReply();
    bool openPartial();
    bool prepareFolder();
    void adoptFinal();
    void tell();
    qint64 free() const;

    DownloadSpec m_spec;
    DownloadPolicy m_policy;
    QNetworkAccessManager m_http;
    QPointer<QNetworkReply> m_reply;
    QTimer m_retry;
    QTimer m_hashPoll;
    QElapsedTimer m_lastTold;
    State m_state = State::Idle;
    DownloadResult m_result;
    int m_fd = -1;
    qint64 m_pos = 0;         // what the partial holds
    qint64 m_attemptStart = 0; // m_pos when this attempt began
    qint64 m_sinceCheck = 0;   // bytes since the free space was last looked at
    int m_failures = 0;
    int m_delayMs = 0;
    int m_redirects = 0;
    bool m_headersDone = false;
    bool m_zeroTried = false;  // a restart from zero was already made for a 416 or a bad Content-Range
    std::shared_ptr<std::atomic<bool>> m_cancel;
    std::shared_ptr<std::atomic<qint64>> m_hashed;
    std::shared_ptr<std::atomic<bool>> m_workerDone;
    quint64 m_generation = 0;
};

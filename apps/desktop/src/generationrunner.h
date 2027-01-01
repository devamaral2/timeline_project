#pragma once

#include <QDeadlineTimer>
#include <QElapsedTimer>
#include <QJsonObject>
#include <QList>
#include <QNetworkReply>
#include <QObject>
#include <QPointer>
#include <QSet>
#include <QString>
#include <QStringDecoder>
#include <QTimer>
#include <memory>
#include <optional>

#include "apiclient.h"

class LlamaHost;
class Session;

// Makes, on this computer, the model calls of the turns the server runs with a model that is here (ADR 0107), and hands the folder
// requests of the same poll to `RemoteFolders`. The agent, its tools and the conversation are the server's: this class only takes a
// request, asks this computer's `llama-server` and sends back what it said. It has no screen and writes nothing to disk or to a log.
//
//  - One long poll of the orders at a time, again at once when it ends, after a wait that doubles when it fails (up to less than the
//    time the server waits for a claim). Nothing is polled before the person signs in, and a sign-out or another account throws away
//    what was running without telling the API about it.
//  - A `generate` order is claimed as soon as it comes. The calls run one at a time, in the order they came (llama-server has one
//    slot); the ones that wait, and the one that loads the model or reads the prompt, say so with an empty piece every couple of
//    seconds.
//  - Only `/v1/chat/completions` of the app's own server (`LlamaHost`, on the loopback address) is called, only with a model that is
//    downloaded here, and only with the fields of `allowed`.
//  - The pieces go one at a time, numbered; one that did not arrive is sent again with the same number. `wanted: false` stops the
//    call at once, which is how the person cancels.
class GenerationRunner : public QObject {
    Q_OBJECT

public:
    GenerationRunner(ApiClient *api, Session *session, LlamaHost *host, const QString &machineId, QObject *parent = nullptr);
    ~GenerationRunner() override;

    // Calls that run or wait here now.
    int active() const { return int(m_queue.size()); }

    // The fields of a request that are handed to llama-server; whatever else came is left out.
    static QJsonObject allowed(const QJsonObject &request);
    // How much of `text` goes in one piece of at most `max` UTF-16 units, without cutting a pair of surrogates in two.
    static int pieceLength(const QString &text, int max);

    // The wait between two polls, the first wait after a failure, how often a call that has nothing to say says it is alive, how
    // often what arrived is sent, and for how long a piece is sent again before the call is given up; tests shorten them.
    void setPollGap(int milliseconds) { m_gapMs = milliseconds; }
    void setRetryInterval(int milliseconds) { m_retryBase = m_resendMs = milliseconds; }
    void setBeatInterval(int milliseconds) { m_beatMs = milliseconds; }
    void setBatchInterval(int milliseconds) { m_tick.setInterval(milliseconds); }
    void setGiveUpAfter(int milliseconds) { m_giveUpMs = milliseconds; }

    static constexpr int kGapMs = 250;
    // The gap when the poll brought nothing new: what is still being answered comes again at once.
    static constexpr int kKnownGapMs = 500;
    static constexpr int kRetryMs = 2 * 1000;
    static constexpr int kRetryMaxMs = 15 * 1000;
    static constexpr int kResendMs = 1000;
    static constexpr int kBeatMs = 2 * 1000;
    static constexpr int kBatchMs = 120;
    static constexpr int kGiveUpMs = 60 * 1000;
    static constexpr int kMaxPiece = 4 * 1024; // MAX_MACHINE_GENERATION_CHUNK

signals:
    // A claimed call is over here (answered, failed or not wanted any more); tests wait for it.
    void finished(const QString &id);
    // A folder request came in the poll (ADR 0102, `RemoteFolders` answers it). It comes in every poll until it is answered, so the
    // same one is emitted again.
    void folderRequested(const MachineOrder &order);

private:
    struct Generation {
        QString id;
        QString modelId;
        QJsonObject request;
        bool claimed = false;
        bool asked = false;    // its turn at the model came
        bool leased = false;   // holds a lease of the host
        bool answered = false; // the model's part is over: what is left is to send it
        bool over = false;     // forgotten: what still arrives for it is not news
        bool inFlight = false;
        std::unique_ptr<QObject> ticket; // of the lease asked of the host: gone, the ask is forgotten
        QPointer<QNetworkReply> reply;
        QStringDecoder decoder{QStringDecoder::Utf8};
        QString unsent;
        int status = 0;
        QString failure;
        int seq = 0;
        std::optional<MachineGenerationOutput> sending; // in flight, or to be sent again
        QElapsedTimer sinceSent;
        QElapsedTimer failing;
        QDeadlineTimer resendAt;
    };
    using Item = std::shared_ptr<Generation>;

    void onSession();
    void poll();
    void polled(int epoch, const ApiReply<QList<MachineOrder>> &reply);
    void later(int milliseconds);
    void claim(const MachineOrder &order);
    void claimed(const Item &item, const ApiReply<MachineGenerationJob> &reply);
    void startNext();
    void ready(const Item &item, bool ok, const QString &kind);
    void read(const Item &item);
    void replied(const Item &item);
    void answered(const Item &item, const QString &failure);
    void tick();
    void pump(const Item &item);
    void send(const Item &item);
    void sent(const Item &item, const ApiReply<MachineGenerationReceipt> &reply);
    void release(const Item &item);
    void stopRequest(const Item &item);
    void drop(const Item &item);
    void dropEverything();

    ApiClient *m_api;
    Session *m_session;
    LlamaHost *m_host;
    QString m_machineId;
    QString m_account;
    int m_epoch = 0; // grows when what was asked for stops being ours
    bool m_polling = false;
    int m_gapMs = kGapMs;
    int m_retryBase = kRetryMs;
    int m_retryNow = 0;
    int m_resendMs = kResendMs;
    int m_beatMs = kBeatMs;
    int m_giveUpMs = kGiveUpMs;
    QList<Item> m_queue;  // in the order the orders came
    QSet<QString> m_seen; // ids taken here: never claimed twice
    QTimer m_tick;
    QTimer m_wait;
};

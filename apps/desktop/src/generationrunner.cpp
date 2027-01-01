#include "generationrunner.h"

#include <QNetworkRequest>

#include "llamahost.h"
#include "localmodels.h"
#include "session.h"

namespace {

constexpr int kMaxSeen = 5000;
// The end of the program arrives a moment after its connection closes.
constexpr int kDeathWaitMs = 400;

} // namespace

GenerationRunner::GenerationRunner(ApiClient *api, Session *session, LlamaHost *host, const QString &machineId, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_host(host), m_machineId(machineId) {
    m_tick.setInterval(kBatchMs);
    connect(&m_tick, &QTimer::timeout, this, &GenerationRunner::tick);
    m_wait.setSingleShot(true);
    connect(&m_wait, &QTimer::timeout, this, &GenerationRunner::poll);
    connect(m_session, &Session::stateChanged, this, &GenerationRunner::onSession);
    connect(m_session, &Session::userChanged, this, &GenerationRunner::onSession);
    onSession();
}

GenerationRunner::~GenerationRunner() {
    dropEverything();
}

QJsonObject GenerationRunner::allowed(const QJsonObject &request) {
    static const QStringList fields = {"model",       "messages",    "stream",          "stream_options",      "max_tokens",
                                       "temperature", "top_p",       "tools",           "tool_choice",         "parallel_tool_calls",
                                       "stop",        "seed",        "response_format", "chat_template_kwargs"};
    QJsonObject out;
    for (const QString &field : fields)
        if (request.contains(field))
            out.insert(field, request.value(field));
    return out;
}

int GenerationRunner::pieceLength(const QString &text, int max) {
    if (text.size() <= max)
        return int(text.size());
    return text.at(max - 1).isHighSurrogate() ? max - 1 : max;
}

// ---- The session ----

void GenerationRunner::onSession() {
    if (m_session->state() == "signedOut") {
        dropEverything();
        return;
    }
    if (m_session->state() != "signedIn")
        return; // a sign-in on its way goes on; another user is what ends what runs
    const QString account = m_session->accountKey();
    if (account != m_account) {
        if (!m_account.isEmpty())
            dropEverything();
        m_account = account;
    }
    poll();
}

// What a user left running is not told to the API of the next one.
void GenerationRunner::dropEverything() {
    ++m_epoch;
    m_polling = false;
    m_retryNow = 0;
    m_wait.stop();
    m_tick.stop();
    m_seen.clear();
    const QList<Item> items = std::exchange(m_queue, {});
    for (const Item &item : items) {
        item->over = true;
        stopRequest(item);
        release(item);
    }
}

// ---- The orders ----

void GenerationRunner::later(int milliseconds) {
    if (!m_wait.isActive())
        m_wait.start(qMax(0, milliseconds));
}

void GenerationRunner::poll() {
    if (m_polling || m_session->state() != "signedIn" || m_machineId.isEmpty())
        return;
    m_polling = true;
    const int epoch = m_epoch;
    QPointer<GenerationRunner> self(this);
    m_api->pollMachineOrders(m_machineId, [self, epoch](const ApiReply<QList<MachineOrder>> &reply) {
        if (self)
            self->polled(epoch, reply);
    });
}

void GenerationRunner::polled(int epoch, const ApiReply<QList<MachineOrder>> &reply) {
    if (epoch != m_epoch)
        return;
    m_polling = false;
    if (!reply.ok()) {
        if (reply.error.kind == ApiError::Unauthorized)
            return; // the session's own flow decides; the next sign-in polls again
        m_retryNow = m_retryNow > 0 ? qMin(m_retryNow * 2, kRetryMaxMs) : m_retryBase;
        later(reply.error.kind == ApiError::RateLimited ? qMax(m_retryNow, reply.error.retryAfterSeconds * 1000) : m_retryNow);
        return;
    }
    m_retryNow = 0;
    bool again = false;
    for (const MachineOrder &order : reply.value) {
        if (order.isFolderRequest()) {
            again = true;
            emit folderRequested(order);
        } else if (order.kind == QLatin1String("generate")) {
            if (m_seen.contains(order.id))
                again = true;
            else
                claim(order);
        }
        if (epoch != m_epoch)
            return;
    }
    later(again ? qMax(m_gapMs, kKnownGapMs) : m_gapMs);
}

void GenerationRunner::claim(const MachineOrder &order) {
    if (m_seen.size() > kMaxSeen)
        m_seen.clear();
    m_seen.insert(order.id);
    const Item item = std::make_shared<Generation>();
    item->id = order.id;
    m_queue << item; // its place is the one it came in, whenever the claim is answered
    QPointer<GenerationRunner> self(this);
    std::weak_ptr<Generation> weak = item;
    m_api->claimGeneration(m_machineId, order.id, [self, weak](const ApiReply<MachineGenerationJob> &reply) {
        if (const Item found = weak.lock(); self && found && !found->over)
            self->claimed(found, reply);
    });
}

void GenerationRunner::claimed(const Item &item, const ApiReply<MachineGenerationJob> &reply) {
    if (!reply.ok()) {
        // 404: taken or ended. Anything else: the claim was not heard, and the order comes again if it is still there.
        if (reply.error.kind != ApiError::NotFound)
            m_seen.remove(item->id);
        drop(item);
        return;
    }
    item->claimed = true;
    item->modelId = reply.value.modelId;
    item->request = allowed(reply.value.request);
    if (!m_tick.isActive())
        m_tick.start();
    pump(item); // the first sign of life goes at once
    startNext();
}

// ---- The model ----

void GenerationRunner::startNext() {
    for (const Item &item : std::as_const(m_queue)) {
        if (item->answered)
            continue;
        if (!item->claimed || item->asked)
            return; // the first in line is not here yet, or is at work
        const Item next = item;
        next->asked = true;
        const LocalModel *model = LocalModels::find(next->modelId);
        if (!model || !LocalModels::isDownloaded(*model)) {
            answered(next, QStringLiteral("missing"));
            return;
        }
        next->ticket = std::make_unique<QObject>();
        std::weak_ptr<Generation> weak = next;
        m_host->acquire(*model, next->ticket.get(), [this, weak](const LlamaReady &result) {
            if (const Item found = weak.lock(); found && !found->over)
                ready(found, result.ok, result.kind);
            else if (result.ok)
                m_host->release();
        });
        return;
    }
}

void GenerationRunner::ready(const Item &item, bool ok, const QString &kind) {
    if (!ok) {
        answered(item, kind);
        return;
    }
    item->leased = true;
    QNetworkReply *reply = m_host->post(QStringLiteral("/v1/chat/completions"), item->request, true);
    item->request = {};
    if (!reply) {
        answered(item, QStringLiteral("process"));
        return;
    }
    item->reply = reply;
    std::weak_ptr<Generation> weak = item;
    connect(reply, &QNetworkReply::readyRead, this, [this, weak] {
        if (const Item found = weak.lock())
            read(found);
    });
    connect(reply, &QNetworkReply::finished, this, [this, weak] {
        if (const Item found = weak.lock())
            replied(found);
    });
}

void GenerationRunner::read(const Item &item) {
    if (!item->reply)
        return;
    const int status = item->reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    if (status > 0)
        item->status = status;
    item->unsent += QString(item->decoder.decode(item->reply->readAll()));
}

void GenerationRunner::replied(const Item &item) {
    QNetworkReply *reply = item->reply;
    if (!reply)
        return;
    read(item);
    const bool whole = item->status >= 400 || (item->status > 0 && reply->error() == QNetworkReply::NoError);
    item->reply = nullptr;
    reply->deleteLater();
    if (whole) {
        answered(item, {}); // an error status goes as it is, with its body: the server reads it
        return;
    }
    // The connection broke: when the program is gone, why it went is the host's to say.
    std::weak_ptr<Generation> weak = item;
    QTimer::singleShot(kDeathWaitMs, this, [this, weak] {
        if (const Item found = weak.lock(); found && !found->over)
            answered(found, m_host->lastDeath().isEmpty() ? QStringLiteral("process") : m_host->lastDeath());
    });
}

void GenerationRunner::answered(const Item &item, const QString &failure) {
    if (item->answered)
        return;
    item->answered = true;
    item->failure = failure;
    release(item);
    // Not from here: the host may be in the middle of telling those who wait for it.
    QTimer::singleShot(0, this, &GenerationRunner::startNext);
    pump(item);
}

// ---- The pieces ----

void GenerationRunner::tick() {
    const QList<Item> items = m_queue;
    for (const Item &item : items)
        pump(item);
}

void GenerationRunner::pump(const Item &item) {
    if (item->over || !item->claimed || item->inFlight)
        return;
    if (item->sending) {
        if (item->resendAt.hasExpired())
            send(item);
        return;
    }
    if (!item->answered && item->unsent.isEmpty() && item->sinceSent.isValid() && item->sinceSent.elapsed() < m_beatMs)
        return;
    MachineGenerationOutput output;
    output.seq = item->seq;
    output.status = item->status;
    const int length = pieceLength(item->unsent, kMaxPiece);
    output.text = item->unsent.left(length);
    item->unsent.remove(0, length);
    if (item->answered && item->unsent.isEmpty()) {
        output.done = item->failure.isEmpty();
        output.failure = item->failure;
    }
    item->sending = output;
    send(item);
}

void GenerationRunner::send(const Item &item) {
    item->inFlight = true;
    item->sinceSent.start();
    const MachineGenerationOutput output = *item->sending;
    QPointer<GenerationRunner> self(this);
    std::weak_ptr<Generation> weak = item;
    m_api->sendGenerationOutput(m_machineId, item->id, output, [self, weak](const ApiReply<MachineGenerationReceipt> &reply) {
        if (const Item found = weak.lock(); self && found && !found->over)
            self->sent(found, reply);
    });
}

void GenerationRunner::sent(const Item &item, const ApiReply<MachineGenerationReceipt> &reply) {
    item->inFlight = false;
    if (reply.ok()) {
        const bool last = item->sending->done || !item->sending->failure.isEmpty();
        item->sending.reset();
        item->failing.invalidate();
        ++item->seq;
        if (last || !reply.value.wanted)
            drop(item);
        else if (item->answered || item->unsent.size() >= kMaxPiece)
            pump(item);
        return;
    }
    const ApiError::Kind kind = reply.error.kind;
    const bool passing = kind == ApiError::Network || kind == ApiError::Unavailable || kind == ApiError::RateLimited
                         || kind == ApiError::Unauthorized;
    if (!item->failing.isValid())
        item->failing.start();
    if (!passing || item->failing.elapsed() > m_giveUpMs) {
        drop(item);
        return;
    }
    item->resendAt.setRemainingTime(qMax(m_resendMs, reply.error.retryAfterSeconds * 1000));
}

// ---- The end ----

void GenerationRunner::release(const Item &item) {
    item->ticket.reset();
    if (item->leased) {
        item->leased = false;
        m_host->release();
    }
}

// Closing the connection is what makes llama-server stop and free its slot.
void GenerationRunner::stopRequest(const Item &item) {
    if (QNetworkReply *reply = item->reply) {
        item->reply = nullptr;
        reply->disconnect(this); // `abort` says `finished` at once
        reply->abort();
        reply->deleteLater();
    }
}

void GenerationRunner::drop(const Item &item) {
    const Item gone = item; // the caller's reference may be the queue's own
    if (gone->over)
        return;
    gone->over = true;
    stopRequest(gone);
    release(gone);
    m_queue.removeOne(gone);
    if (m_queue.isEmpty())
        m_tick.stop();
    QTimer::singleShot(0, this, &GenerationRunner::startNext);
    if (gone->claimed)
        emit finished(gone->id);
}

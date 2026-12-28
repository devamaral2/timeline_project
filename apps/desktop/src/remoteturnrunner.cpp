#include "remoteturnrunner.h"

#include <QDateTime>

#include "llamahost.h"
#include "localchatreporter.h"
#include "localchatstore.h"
#include "localmodelclient.h"
#include "localmodels.h"
#include "session.h"

namespace {

constexpr int kMaxHandled = 5000;
constexpr int kMaxDetail = 200;

QString nowIso() {
    return QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
}

bool downloaded(const QString &modelId) {
    for (const LocalModel &model : LocalModels::downloaded())
        if (model.id == modelId)
            return true;
    return false;
}

} // namespace

RemoteTurnRunner::RemoteTurnRunner(ApiClient *api, Session *session, LlamaHost *host, LocalChatReporter *reporter,
                                   const QString &machineId, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_host(host), m_reporter(reporter), m_machineId(machineId) {
    m_progress.setInterval(kProgressMs);
    connect(&m_progress, &QTimer::timeout, this, &RemoteTurnRunner::tick);
    m_wait.setSingleShot(true);
    connect(&m_wait, &QTimer::timeout, this, &RemoteTurnRunner::poll);
    connect(m_session, &Session::stateChanged, this, &RemoteTurnRunner::onSession);
    connect(m_session, &Session::userChanged, this, &RemoteTurnRunner::onSession);
    onSession();
}

RemoteTurnRunner::~RemoteTurnRunner() {
    ++m_generation;
    for (Chat &chat : m_chats)
        if (chat.session) {
            chat.session->disconnect(this);
            chat.session->close();
        }
}

int RemoteTurnRunner::running() const {
    int count = 0;
    for (const Chat &chat : m_chats)
        for (const Run &run : chat.runs)
            count += !isFinalLocalStatus(run.lastStatus);
    return count;
}

QString RemoteTurnRunner::readableFailure(const QString &kind, const QString &detail) {
    const QString shown = detail.simplified().left(kMaxDetail);
    const QString tail = shown.isEmpty() ? QString() : QStringLiteral(" (") + shown + QLatin1Char(')');
    if (kind == QLatin1String("missing"))
        return QStringLiteral("O llama-server não está instalado neste computador. Abra o app Candeia nele e instale-o por lá.");
    if (kind == QLatin1String("version"))
        return QStringLiteral("O llama-server deste computador é de uma versão que o app não usa") + tail
               + QStringLiteral(". Atualize-o pelo app Candeia.");
    if (kind == QLatin1String("modelFile"))
        return QStringLiteral("O arquivo do modelo não está inteiro neste computador. Baixe-o de novo pelo app Candeia.");
    if (kind == QLatin1String("memory"))
        return QStringLiteral("O computador ficou sem memória para carregar este modelo.");
    if (kind == QLatin1String("context"))
        return QStringLiteral("A conversa não cabe mais no contexto do modelo") + (shown.isEmpty() ? QString() : QStringLiteral(" (") + shown + QStringLiteral(" tokens)"))
               + QStringLiteral(". Comece outra conversa.");
    if (kind == QLatin1String("process") || kind == QLatin1String("timeout"))
        return QStringLiteral("O llama-server parou ou não terminou de abrir neste computador") + tail + QLatin1Char('.');
    if (kind == QLatin1String("server") || kind == QLatin1String("request"))
        return QStringLiteral("O llama-server recusou o pedido") + tail + QLatin1Char('.');
    return QStringLiteral("O modelo não conseguiu responder neste computador") + tail + QLatin1Char('.');
}

// ---- The session ----

void RemoteTurnRunner::onSession() {
    const QString account = m_session->state() == "signedIn" ? m_session->accountKey() : QString();
    if (account.isEmpty())
        return; // the sign-in that comes back (a renewal) goes on; another user is what ends what runs
    if (account != m_account) {
        if (!m_account.isEmpty())
            dropEverything();
        m_account = account;
    }
    poll();
}

// What a user left running is not told to the API of the next one: the sessions end here and the reporter's own record of the
// previous account reports them cut off at its next sign-in.
void RemoteTurnRunner::dropEverything() {
    ++m_generation;
    m_polling = false;
    m_draining = false;
    m_incoming.clear();
    m_wait.stop();
    m_retryNow = 0;
    m_progress.stop();
    const QList<Chat> chats = m_chats.values();
    m_chats.clear();
    for (const Chat &chat : chats)
        if (chat.session) {
            chat.session->disconnect(this);
            chat.session->close();
            chat.session->deleteLater();
        }
}

// ---- The orders ----

void RemoteTurnRunner::later(int milliseconds) {
    if (!m_wait.isActive())
        m_wait.start(qMax(0, milliseconds));
}

void RemoteTurnRunner::poll() {
    if (m_polling || m_draining || m_session->state() != "signedIn" || m_machineId.isEmpty())
        return;
    m_polling = true;
    const int generation = m_generation;
    QPointer<RemoteTurnRunner> self(this);
    m_api->pollMachineOrders(m_machineId, [self, generation](const ApiReply<QList<MachineOrder>> &reply) {
        if (self)
            self->polled(generation, reply);
    });
}

void RemoteTurnRunner::polled(int generation, const ApiReply<QList<MachineOrder>> &reply) {
    if (generation != m_generation)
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
    bool folders = false;
    for (const MachineOrder &order : reply.value) {
        if (order.isFolderRequest()) {
            folders = true;
            emit folderRequested(order);
            continue;
        }
        bool known = m_handled.contains(order.id);
        for (const MachineOrder &waiting : std::as_const(m_incoming))
            known = known || waiting.id == order.id;
        if (!known)
            m_incoming << order;
    }
    if (m_incoming.isEmpty())
        later(folders ? qMax(m_gapMs, kFolderGapMs) : m_gapMs);
    else
        drain(generation);
}

// One order at a time: the API's "yes" first, then the order runs.
void RemoteTurnRunner::drain(int generation) {
    if (generation != m_generation || m_draining)
        return;
    if (m_incoming.isEmpty()) {
        later(m_gapMs);
        return;
    }
    m_draining = true;
    const MachineOrder order = m_incoming.first();
    QPointer<RemoteTurnRunner> self(this);
    m_api->acceptMachineOrder(m_machineId, order.id, [self, generation, order](const ApiReply<MachineOrderAcceptance> &reply) {
        if (self)
            self->accepted(generation, order, reply);
    });
}

void RemoteTurnRunner::accepted(int generation, const MachineOrder &order, const ApiReply<MachineOrderAcceptance> &reply) {
    if (generation != m_generation)
        return;
    m_draining = false;
    if (!m_incoming.isEmpty() && m_incoming.first().id == order.id)
        m_incoming.removeFirst();
    if (!reply.ok()) {
        // The "yes" was not asked or not heard: the order stays pending on the API and the next poll brings it again.
        m_incoming.clear();
        if (reply.error.kind == ApiError::Unauthorized)
            return;
        m_retryNow = m_retryNow > 0 ? qMin(m_retryNow * 2, kRetryMaxMs) : m_retryBase;
        later(m_retryNow);
        return;
    }
    m_retryNow = 0;
    if (reply.value.accepted && !m_handled.contains(order.id)) {
        if (m_handled.size() > kMaxHandled)
            m_handled.clear();
        m_handled.insert(order.id);
        if (order.kind == QLatin1String("turn"))
            begin(order);
        else if (order.kind == QLatin1String("stop"))
            stop(order);
    }
    drain(generation);
}

// ---- A turn ----

void RemoteTurnRunner::failBeforeStart(const MachineOrder &order, const QString &modelName, const QString &reason) {
    Run run;
    run.turnId = order.turnId;
    run.message = order.message;
    run.projectId = order.projectId;
    run.modelName = modelName;
    run.startedAt = nowIso();
    tell(order.sessionId, run, QStringLiteral("failed"), reason, -1, -1, true);
    emit turnEnded(order.turnId, QStringLiteral("failed"));
}

void RemoteTurnRunner::begin(const MachineOrder &order) {
    if (m_turns.contains(order.turnId))
        return; // the same turn never runs twice
    m_turns.insert(order.turnId);
    const LocalModel *model = LocalModels::find(order.modelId);
    const QString modelName = model ? model->name : order.modelId;
    if (!LocalChatStore::validId(order.sessionId)) {
        failBeforeStart(order, modelName, QStringLiteral("Esta conversa não tem um identificador que o app do computador aceite."));
        return;
    }
    if (!model || !downloaded(model->id)) {
        failBeforeStart(order, modelName,
                        QStringLiteral("O modelo %1 não está instalado neste computador. Instale-o pelo app Candeia ou pelo web e tente de novo.")
                            .arg(modelName));
        return;
    }
    if (m_holds && m_holds(order.sessionId) && !m_chats.contains(order.sessionId)) {
        failBeforeStart(order, modelName,
                        QStringLiteral("Esta conversa está aberta no app do computador. Continue por lá, ou feche a aba e tente de novo."));
        return;
    }
    const bool haveHistory = LocalChatStore::exists(order.sessionId);
    if (order.resume && !haveHistory && !m_chats.contains(order.sessionId)) {
        failBeforeStart(order, modelName, QStringLiteral("O histórico desta conversa não está neste computador."));
        return;
    }
    Chat &chat = m_chats[order.sessionId];
    chat.sessionId = order.sessionId;
    if (!chat.session) {
        AgentOpenOptions options;
        options.model = model->id;
        if (haveHistory)
            options.resumeId = order.sessionId;
        else
            options.sessionId = order.sessionId;
        chat.session = new LocalModelSession(m_host, nullptr, options, this);
        const QString sessionId = order.sessionId;
        connect(chat.session, &LocalModelSession::turnFinished, this, [this, sessionId] { ended(sessionId); });
    } else {
        chat.session->setModel(model->id);
    }
    Run run;
    run.turnId = order.turnId;
    run.message = order.message;
    run.projectId = order.projectId;
    run.modelName = modelName;
    run.startedAt = nowIso();
    run.lastStatus = QStringLiteral("preparing");
    chat.runs << run;
    tell(order.sessionId, run, QStringLiteral("preparing"), QString());
    if (!m_progress.isActive())
        m_progress.start();
    chat.session->sendAs(order.turnId, order.message);
}

void RemoteTurnRunner::stop(const MachineOrder &order) {
    auto found = m_chats.find(order.sessionId);
    if (found == m_chats.end() || !found->session)
        return; // nothing runs here for it: the API closed the turn already
    bool mine = false;
    for (Run &run : found->runs)
        if (run.turnId == order.turnId && !isFinalLocalStatus(run.lastStatus)) {
            run.stopped = true;
            mine = true;
        }
    if (!mine)
        return;
    // Stopping can end the turn on the spot (and with it the session of this chat): nothing of `found` is used after the call.
    QPointer<LocalModelSession> session = found->session;
    session->stopTurn(order.turnId);
    // A turn taken out of the queue never ends by itself: it is told now.
    if (session && m_chats.contains(order.sessionId) && session->turnStatus(order.turnId).isEmpty())
        ended(order.sessionId);
}

void RemoteTurnRunner::tell(const QString &sessionId, const Run &run, const QString &status, const QString &answer, qint64 inputTokens,
                            qint64 outputTokens, bool final) {
    LocalTurnReport report;
    report.id = run.turnId;
    report.message = run.message.isEmpty() ? QStringLiteral("-") : run.message;
    report.status = status;
    report.answer = answer;
    report.model = run.modelName;
    report.startedAt = run.startedAt;
    report.inputTokens = inputTokens;
    report.outputTokens = outputTokens;
    if (final)
        report.finishedAt = nowIso();
    m_reporter->report(QStringLiteral("local-model"), sessionId, run.projectId, report);
}

// About every second, what the model has said of the turns that run.
void RemoteTurnRunner::tick() {
    bool any = false;
    for (Chat &chat : m_chats) {
        if (!chat.session)
            continue;
        for (Run &run : chat.runs) {
            if (isFinalLocalStatus(run.lastStatus))
                continue;
            any = true;
            const QString where = chat.session->turnStatus(run.turnId);
            QString status;
            QString answer;
            if (where == QLatin1String("open")) {
                status = chat.session->opening() ? QStringLiteral("preparing") : QStringLiteral("running");
                answer = chat.session->turnAnswer(run.turnId);
            } else if (where == QLatin1String("queued")) {
                status = QStringLiteral("preparing");
            } else {
                continue; // it ended: `ended` tells it
            }
            if (status == run.lastStatus && answer == run.lastAnswer)
                continue;
            run.lastStatus = status;
            run.lastAnswer = answer;
            tell(chat.sessionId, run, status, answer);
        }
    }
    if (!any)
        m_progress.stop();
}

void RemoteTurnRunner::ended(const QString &sessionId) {
    auto found = m_chats.find(sessionId);
    if (found == m_chats.end() || !found->session)
        return;
    LocalModelSession *session = found->session;
    const QVariantMap failure = session->error();
    QList<QPair<QString, QString>> done;
    for (Run &run : found->runs) {
        if (isFinalLocalStatus(run.lastStatus))
            continue;
        const QString where = session->turnStatus(run.turnId);
        if (where == QLatin1String("open") || where == QLatin1String("queued"))
            continue;
        QString status;
        QString answer = session->turnAnswer(run.turnId);
        qint64 input = -1;
        qint64 output = -1;
        if (where == QLatin1String("completed")) {
            status = QStringLiteral("completed");
            const QVariantMap usage = session->usage();
            input = usage.contains("inputTokens") ? usage.value("inputTokens").toLongLong() : -1;
            output = usage.contains("outputTokens") ? usage.value("outputTokens").toLongLong() : -1;
        } else if (where == QLatin1String("interrupted") || run.stopped) {
            status = QStringLiteral("cancelled");
        } else {
            status = QStringLiteral("failed");
            answer = readableFailure(failure.value("kind").toString(), failure.value("detail").toString());
        }
        run.lastStatus = status;
        run.lastAnswer = answer;
        tell(sessionId, run, status, answer, input, output, true);
        done << qMakePair(run.turnId, status);
    }
    bool open = false;
    for (const Run &run : std::as_const(found->runs))
        open = open || !isFinalLocalStatus(run.lastStatus);
    if (!open && !session->running())
        discard(sessionId);
    for (const auto &pair : done)
        emit turnEnded(pair.first, pair.second);
}

// The model leaves the memory with the last turn: nothing is kept open for a conversation nobody is writing in.
void RemoteTurnRunner::discard(const QString &sessionId) {
    const Chat chat = m_chats.take(sessionId);
    if (!chat.session)
        return;
    chat.session->disconnect(this);
    chat.session->close();
    chat.session->deleteLater();
}

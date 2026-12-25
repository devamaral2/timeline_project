#include "localchatreporter.h"

#include <QDateTime>
#include <QJsonArray>
#include <QJsonDocument>
#include <QPointer>

#include "redaction.h"
#include "session.h"
#include "workspace.h"

namespace {

// LOCAL_CHAT_LIMITS (packages/contracts/src/tasks/local-chat-report.ts, ADR 0032): above these the API answers 400.
constexpr int kMaxTurns = 8;
constexpr int kMaxMessage = 20000;
constexpr int kMaxAnswer = 60000;
constexpr int kMaxTrace = 200;
constexpr int kMaxTool = 100;
constexpr int kMaxSummary = 500;
constexpr int kMaxModel = 200;
constexpr int kMaxEffort = 32;
constexpr int kMaxTitle = 120;
// The gateway refuses a body above 512 KiB (413): stay under it.
constexpr qsizetype kBodyBudget = 480 * 1024;

QString cut(const QString &text, int limit) {
    return text.size() <= limit ? text : text.left(limit);
}

QString now() {
    return QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs);
}

int stage(const QString &status) {
    if (status == "preparing")
        return 0;
    if (status == "running" || status == "waiting")
        return 1;
    return 2;
}

} // namespace

QString LocalChatReporter::redacted(const QString &text) {
    return redactSecrets(text);
}

LocalTurnReport LocalChatReporter::clamped(const LocalTurnReport &turn) {
    LocalTurnReport out = turn;
    out.message = cut(redacted(turn.message), kMaxMessage);
    out.answer = cut(redacted(turn.answer), kMaxAnswer);
    out.model = cut(turn.model, kMaxModel);
    out.effort = cut(turn.effort, kMaxEffort);
    out.trace.clear();
    for (const LocalTraceItem &item : turn.trace) {
        if (out.trace.size() >= kMaxTrace)
            break;
        out.trace << LocalTraceItem{cut(redacted(item.tool), kMaxTool), cut(redacted(item.summary), kMaxSummary)};
    }
    return out;
}

LocalChatReporter::LocalChatReporter(ApiClient *api, Session *session, Workspace *workspace, QSettings *settings, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_workspace(workspace), m_settings(settings) {
    m_retry.setSingleShot(true);
    connect(&m_retry, &QTimer::timeout, this, &LocalChatReporter::pump);
    m_heartbeat.setInterval(kHeartbeatMs);
    connect(&m_heartbeat, &QTimer::timeout, this, &LocalChatReporter::beat);
    m_heartbeat.start();
    connect(m_session, &Session::stateChanged, this, &LocalChatReporter::adoptAccount);
    connect(m_session, &Session::userChanged, this, &LocalChatReporter::adoptAccount);
    adoptAccount();
}

LocalChatReporter::Chat *LocalChatReporter::chatOf(const QString &program, const QString &sessionId) {
    for (Chat &chat : m_chats)
        if (chat.program == program && chat.sessionId == sessionId)
            return &chat;
    return nullptr;
}

const LocalChatReporter::Chat *LocalChatReporter::chatOf(const QString &program, const QString &sessionId) const {
    for (const Chat &chat : m_chats)
        if (chat.program == program && chat.sessionId == sessionId)
            return &chat;
    return nullptr;
}

QString LocalChatReporter::taskIdOf(const QString &program, const QString &sessionId) const {
    const Chat *chat = chatOf(program, sessionId);
    return chat ? chat->taskId : QString();
}

bool LocalChatReporter::hasOpenTurn(const QString &program, const QString &sessionId) const {
    if (const Chat *chat = chatOf(program, sessionId))
        for (const Entry &entry : chat->turns)
            if (!entry.turn.isFinal())
                return true;
    return false;
}

int LocalChatReporter::unsent() const {
    int count = 0;
    for (const Chat &chat : m_chats)
        for (const Entry &entry : chat.turns)
            count += entry.dirty;
    return count;
}

void LocalChatReporter::setMachineId(const QString &machineId) {
    if (m_machineId == machineId)
        return;
    m_machineId = machineId;
    pump();
}

// ---- What the chat tells ----

void LocalChatReporter::report(const QString &program, const QString &sessionId, const QString &projectId, const LocalTurnReport &turn,
                               const QString &title) {
    if (program.isEmpty() || sessionId.isEmpty() || turn.id.isEmpty() || m_refused.contains(turn.id))
        return;
    Chat *chat = chatOf(program, sessionId);
    if (!chat) {
        m_chats << Chat{program, sessionId, projectId, {}, {}, {}};
        chat = &m_chats.last();
    }
    if (chat->title.isEmpty() && !title.trimmed().isEmpty())
        chat->title = cut(redacted(title.trimmed()), kMaxTitle);
    if (!projectId.isEmpty())
        chat->projectId = projectId;
    LocalTurnReport next = clamped(turn);
    Entry *entry = nullptr;
    for (Entry &candidate : chat->turns)
        if (candidate.turn.id == next.id)
            entry = &candidate;
    if (!entry) {
        if (next.startedAt.isEmpty())
            next.startedAt = now();
        if (next.isFinal() && next.finishedAt.isEmpty())
            next.finishedAt = now();
        chat->turns << Entry{next, 1, true};
    } else {
        if (entry->turn.isFinal())
            return; // a turn that ended never changes
        if (stage(next.status) < stage(entry->turn.status))
            next.status = entry->turn.status; // a status only goes forward
        if (next.startedAt.isEmpty())
            next.startedAt = entry->turn.startedAt;
        if (next.isFinal() && next.finishedAt.isEmpty())
            next.finishedAt = now();
        if (next.toJson() == entry->turn.toJson())
            return;
        entry->turn = next;
        ++entry->revision;
        entry->dirty = true;
    }
    save();
    sendNow();
}

// Something new to say: it does not wait for the next retry, unless the server asked to be waited for.
void LocalChatReporter::sendNow() {
    if (!m_rateLimited)
        m_retry.stop();
    pump();
}

void LocalChatReporter::closeOpenTurns(const QString &program, const QString &sessionId, const QString &status) {
    Chat *chat = chatOf(program, sessionId);
    if (!chat)
        return;
    bool any = false;
    for (Entry &entry : chat->turns)
        if (!entry.turn.isFinal()) {
            entry.turn.status = status;
            entry.turn.finishedAt = now();
            ++entry.revision;
            entry.dirty = true;
            any = true;
        }
    if (!any)
        return;
    save();
    sendNow();
}

// ---- The API ----

void LocalChatReporter::pump() {
    if (m_inFlight || m_retry.isActive() || m_session->state() != "signedIn")
        return;
    // The first conversation with something the API has not accepted.
    // A conversation with a model of this computer waits for the computer's id: the API refuses it without one, for good.
    Chat *chat = nullptr;
    for (Chat &candidate : m_chats) {
        if (candidate.program == QLatin1String("local-model") && m_machineId.isEmpty())
            continue;
        for (const Entry &entry : candidate.turns)
            if (entry.dirty && !chat)
                chat = &candidate;
    }
    if (!chat)
        return;
    QList<int> picked;
    for (int i = 0; i < chat->turns.size() && picked.size() < kMaxTurns; ++i)
        if (chat->turns[i].dirty)
            picked << i;
    LocalChatReport body;
    body.program = chat->program;
    body.projectId = chat->projectId;
    if (chat->program == QLatin1String("local-model"))
        body.machineId = m_machineId;
    if (chat->taskId.isEmpty())
        body.title = chat->title;
    const auto build = [&](int count) {
        body.turns.clear();
        for (int n = 0; n < count; ++n)
            body.turns << chat->turns[picked[n]].turn;
    };
    int count = int(picked.size());
    build(count);
    // Under the gateway's ceiling: fewer turns first, then a shorter answer and trace for the one that is left.
    while (count > 1 && QJsonDocument(body.toJson()).toJson(QJsonDocument::Compact).size() > kBodyBudget)
        build(--count);
    for (int limit = kMaxAnswer / 2; QJsonDocument(body.toJson()).toJson(QJsonDocument::Compact).size() > kBodyBudget && limit > 100;
         limit /= 2) {
        LocalTurnReport &only = body.turns.first();
        only.answer = cut(only.answer, limit);
        only.message = cut(only.message, limit);
        while (only.trace.size() > limit / 100)
            only.trace.removeLast();
    }
    QList<QPair<QString, int>> sent;
    for (int n = 0; n < count; ++n)
        sent << qMakePair(chat->turns[picked[n]].turn.id, chat->turns[picked[n]].revision);
    m_inFlight = true;
    const QString program = chat->program;
    const QString sessionId = chat->sessionId;
    QPointer<LocalChatReporter> self(this);
    m_api->reportLocalChat(sessionId, body, [self, program, sessionId, sent](const ApiReply<LocalChatResult> &reply) {
        if (self)
            self->answered(program, sessionId, sent, reply);
    });
}

void LocalChatReporter::answered(const QString &program, const QString &sessionId, const QList<QPair<QString, int>> &sent,
                                 const ApiReply<LocalChatResult> &reply) {
    m_inFlight = false;
    Chat *chat = chatOf(program, sessionId);
    const auto settle = [&](const QString &turnId, const QString &serverStatus) {
        if (!chat)
            return;
        for (Entry &entry : chat->turns) {
            if (entry.turn.id != turnId)
                continue;
            int revision = -1;
            for (const auto &pair : sent)
                if (pair.first == turnId)
                    revision = pair.second;
            // The API closed it: that is the truth, and nothing we say later can change it.
            if (isFinalLocalStatus(serverStatus) && entry.turn.status != serverStatus) {
                entry.turn.status = serverStatus;
                if (entry.turn.finishedAt.isEmpty())
                    entry.turn.finishedAt = now();
                entry.dirty = false;
            } else if (entry.revision == revision) {
                entry.dirty = false;
            }
        }
    };
    if (reply.ok()) {
        m_retryNow = 0;
        m_rateLimited = false;
        if (chat && chat->taskId != reply.value.taskId && !reply.value.taskId.isEmpty()) {
            chat->taskId = reply.value.taskId;
            emit taskIdentified(program, sessionId, chat->taskId);
        }
        for (const LocalChatResult::Turn &turn : reply.value.turns)
            settle(turn.id, turn.status);
        // A turn the answer does not name was accepted all the same (the API never drops one).
        for (const auto &pair : sent) {
            bool named = false;
            for (const LocalChatResult::Turn &turn : reply.value.turns)
                named = named || turn.id == pair.first;
            if (!named)
                settle(pair.first, QString());
        }
        prune();
        save();
        m_workspace->notifyTasksChanged(); // the card follows what was just reported
        pump();
        return;
    }
    const ApiError::Kind kind = reply.error.kind;
    if (kind == ApiError::Network || kind == ApiError::Unavailable || kind == ApiError::RateLimited || reply.error.status == 408) {
        // Kept as it is, and sent again in order a little later.
        m_retryNow = m_retryNow == 0 ? m_retryBase : qMin(m_retryNow * 2, qMax(m_retryBase, kRetryMaxMs));
        m_rateLimited = kind == ApiError::RateLimited;
        m_retry.start(m_rateLimited ? qMax(m_retryNow, reply.error.retryAfterSeconds * 1000) : m_retryNow);
        return;
    }
    // The session is gone or being renewed: the app's own flow signs in again, and the sign-in sends.
    if (kind == ApiError::Unauthorized)
        return;
    // Any other 4xx refuses these turns for good: they are dropped and never told again, so they neither
    // jam what comes behind them nor go out once a minute as a sign of life.
    qWarning("Local chat report refused (%d): %s", reply.error.status, qPrintable(reply.error.message));
    if (chat) {
        for (const auto &pair : sent) {
            m_refused.insert(pair.first);
            chat->turns.removeIf([&pair](const Entry &entry) { return entry.turn.id == pair.first; });
        }
        emit refused(program, sessionId);
    }
    prune();
    save();
    pump();
}

// Only what is not settled is kept: an open turn, or one the API has not accepted.
void LocalChatReporter::prune() {
    for (int c = int(m_chats.size()) - 1; c >= 0; --c) {
        Chat &chat = m_chats[c];
        for (int i = int(chat.turns.size()) - 1; i >= 0; --i)
            if (chat.turns[i].turn.isFinal() && !chat.turns[i].dirty)
                chat.turns.removeAt(i);
        // Nothing is waiting for the API in it any more (its task id comes again with the next answer).
        if (chat.turns.isEmpty())
            m_chats.removeAt(c);
    }
}

// The sign of life: the open turns are sent again as they are.
void LocalChatReporter::beat() {
    bool any = false;
    for (Chat &chat : m_chats)
        for (Entry &entry : chat.turns)
            if (!entry.turn.isFinal()) {
                entry.dirty = true;
                any = true;
            }
    if (any)
        pump();
}

// ---- Persistence and the account ----

QString LocalChatReporter::storageKey(const QString &account) const {
    return QStringLiteral("localChat/outbox/") + account;
}

void LocalChatReporter::adoptAccount() {
    const QString account = m_session->state() == "signedIn" ? m_session->accountKey() : QString();
    if (account.isEmpty() || account == m_account) {
        pump(); // the same user signed in again (a renewal that failed): what waited goes now
        return;
    }
    // Another user: what the previous one left stays under their account, and this one's comes back.
    if (!m_account.isEmpty())
        save();
    m_chats.clear();
    m_account = account;
    load();
    pump();
}

void LocalChatReporter::save() {
    if (!m_settings || m_account.isEmpty())
        return;
    QJsonArray chats;
    for (const Chat &chat : m_chats) {
        QJsonArray turns;
        for (const Entry &entry : chat.turns)
            turns << QJsonObject{{"turn", entry.turn.toJson()}, {"dirty", entry.dirty}};
        chats << QJsonObject{{"program", chat.program},
                             {"sessionId", chat.sessionId},
                             {"projectId", chat.projectId},
                             {"taskId", chat.taskId},
                             {"title", chat.title}, // redacted already, like the turns
                             {"turns", turns}};
    }
    if (chats.isEmpty())
        m_settings->remove(storageKey(m_account));
    else
        m_settings->setValue(storageKey(m_account), QString::fromUtf8(QJsonDocument(chats).toJson(QJsonDocument::Compact)));
    m_settings->sync();
}

// What a previous run left: a turn it did not finish is over (the process died with the app), and
// what the API never accepted is sent now.
void LocalChatReporter::load() {
    if (!m_settings)
        return;
    const QJsonArray chats = QJsonDocument::fromJson(m_settings->value(storageKey(m_account)).toString().toUtf8()).array();
    for (const QJsonValue &value : chats) {
        const QJsonObject object = value.toObject();
        Chat chat{object.value("program").toString(),   object.value("sessionId").toString(), object.value("projectId").toString(),
                  object.value("taskId").toString(), {},                                      object.value("title").toString()};
        for (const QJsonValue &item : object.value("turns").toArray()) {
            Entry entry{LocalTurnReport::fromJson(item.toObject().value("turn").toObject()), 1, item.toObject().value("dirty").toBool()};
            if (!entry.turn.isFinal()) {
                entry.turn.status = "interrupted";
                entry.turn.finishedAt = now();
                entry.dirty = true;
            }
            chat.turns << entry;
        }
        if (!chat.program.isEmpty() && !chat.sessionId.isEmpty() && !chat.turns.isEmpty())
            m_chats << chat;
    }
    prune();
    save();
}

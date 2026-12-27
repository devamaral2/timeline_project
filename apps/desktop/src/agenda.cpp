#include "agenda.h"

#include <QPointer>
#include <QTimeZone>
#include <algorithm>

namespace {

QDateTime parse(const QString &iso) {
    return iso.isEmpty() ? QDateTime() : QDateTime::fromString(iso, Qt::ISODateWithMs);
}

QString isoOf(const QDateTime &instant) {
    return instant.toUTC().toString(Qt::ISODateWithMs);
}

QTimeZone zone() {
    return QTimeZone(Agenda::zoneName());
}

} // namespace

QPair<QString, QString> Agenda::dayWindow(const QDate &day) {
    const QDateTime start(day, QTime(0, 0), zone());
    const QDateTime end = QDateTime(day.addDays(1), QTime(0, 0), zone()).addMSecs(-1);
    return {isoOf(start), isoOf(end)};
}

QDate Agenda::dayOf(const QDateTime &instant) {
    return instant.toTimeZone(zone()).date();
}

QVariantMap Agenda::momentOf(const QString &iso, const QDateTime &now) {
    const QDateTime instant = parse(iso);
    if (!instant.isValid())
        return {};
    const QDateTime local = instant.toTimeZone(zone());
    const QDate today = dayOf(now);
    return {{"distance", int(today.daysTo(local.date()))},
            {"date", local.date().toString(Qt::ISODate)},
            {"thisYear", local.date().year() == today.year()},
            // A start at local midnight means the day, with no hour (api-notes 2.3).
            {"time", local.time() == QTime(0, 0) ? QString() : local.toString("HH:mm")}};
}

bool Agenda::isCurrent(const QString &startedAt, const QString &estimatedFinishAt, const QDateTime &now) {
    const QDateTime start = parse(startedAt), finish = parse(estimatedFinishAt);
    return start.isValid() && finish.isValid() && start <= now && now < finish;
}

Agenda::Agenda(ApiClient *api, Workspace *workspace, Session *session, QObject *parent)
    : QObject(parent), m_api(api), m_workspace(workspace) {
    connect(&m_timer, &QTimer::timeout, this, &Agenda::tick);
    connect(workspace, &Workspace::sidebarSearchChanged, this, &Agenda::rebuild);
    connect(workspace, &Workspace::tasksChanged, this, &Agenda::refresh);
    connect(workspace, &Workspace::windowActiveChanged, this, [this] {
        if (!m_running)
            return;
        if (!m_workspace->windowActive()) {
            m_timer.stop();
            return;
        }
        if (m_pollMs > 0)
            m_timer.start(m_pollMs);
        refresh();
    });
    if (session) {
        auto follow = [this, session] {
            if (session->state() == "signedIn")
                start();
            else
                stop();
        };
        connect(session, &Session::stateChanged, this, follow);
        if (session->state() == "signedIn")
            start();
    }
}

void Agenda::start() {
    m_running = true;
    if (m_pollMs > 0 && m_workspace->windowActive())
        m_timer.start(m_pollMs);
    refresh();
}

void Agenda::stop() {
    m_running = false;
    m_inFlight = false;
    m_again = false;
    ++m_generation; // an answer still on its way is for somebody else
    m_timer.stop();
    m_blocks.clear();
    m_loaded = false;
    m_failed = false;
    rebuild();
    emit statusChanged();
}

void Agenda::refresh() {
    if (!m_running)
        return;
    if (m_inFlight) {
        m_again = true;
        return;
    }
    m_inFlight = true;
    m_day = dayOf(now());
    const auto window = dayWindow(m_day);
    const quint64 generation = m_generation;
    QPointer<Agenda> self(this);
    m_api->agendaBlocks(window.first, window.second, [self, generation](const ApiReply<QList<TaskItem>> &reply) {
        if (self)
            self->answered(reply, generation);
    });
}

void Agenda::answered(const ApiReply<QList<TaskItem>> &reply, quint64 generation) {
    if (generation != m_generation)
        return;
    m_inFlight = false;
    const bool wasFailed = m_failed, wasLoaded = m_loaded;
    if (reply.ok()) {
        m_blocks = reply.value;
        // The server answers newest first; a day reads oldest first (a day
        // without hour starts at midnight, so it comes first).
        std::stable_sort(m_blocks.begin(), m_blocks.end(), [](const TaskItem &a, const TaskItem &b) {
            return a.startedAt != b.startedAt ? a.startedAt < b.startedAt : a.id < b.id;
        });
        m_failed = false;
        m_loaded = true;
        rebuild();
    } else {
        m_failed = true; // the rows stay as they were
    }
    if (wasFailed != m_failed || wasLoaded != m_loaded)
        emit statusChanged();
    if (m_again) {
        m_again = false;
        refresh();
    }
}

void Agenda::tick() {
    if (!m_running)
        return;
    if (dayOf(now()) != m_day) {
        refresh();
        return;
    }
    rebuild();
}

void Agenda::rebuild() {
    const QString needle = m_workspace->sidebarSearch().trimmed().toLower();
    const QDateTime instant = now();
    const QTimeZone tz = zone();
    QVariantList rows;
    for (const TaskItem &block : m_blocks) {
        if (!needle.isEmpty() && !block.name.toLower().contains(needle) && !block.projectName.toLower().contains(needle))
            continue;
        const QDateTime start = parse(block.startedAt).toTimeZone(tz);
        const QDateTime finish = parse(block.estimatedFinishAt).toTimeZone(tz);
        // A start at local midnight means the block has no hour (api-notes 2.3).
        const bool allDay = start.isValid() && start.time() == QTime(0, 0);
        const QString from = (!allDay && start.isValid()) ? start.toString("HH:mm") : QString();
        const QString to = (!allDay && finish.isValid()) ? finish.toString("HH:mm") : QString();
        rows << QVariantMap{{"id", block.id},
                            {"title", block.name},
                            {"kind", block.kind},
                            {"projectName", block.projectName},
                            {"personal", block.personal},
                            {"projectGlyph", block.projectGlyph},
                            {"projectHue", block.projectHue},
                            {"allDay", allDay},
                            {"start", from},
                            {"end", to},
                            {"range", to.isEmpty() ? from : from + QString::fromUtf8(" – ") + to},
                            {"current", isCurrent(block.startedAt, block.estimatedFinishAt, instant)},
                            {"linked", block.kind == "chat"}};
    }
    if (rows == m_rows)
        return;
    m_rows = rows;
    emit rowsChanged();
}

void Agenda::open(const QString &id) {
    const TaskItem *found = nullptr;
    for (const TaskItem &block : m_blocks)
        if (block.id == id)
            found = &block;
    if (!found)
        return;
    if (found->kind == "chat") {
        m_workspace->openConversation(found->id, found->name);
        return;
    }
    QPointer<Agenda> self(this);
    m_api->taskRequests(id, [self](const ApiReply<QList<TaskRequestRef>> &reply) {
        if (!self || !reply.ok())
            return;
        for (const TaskRequestRef &ref : reply.value)
            if (ref.kind == "chat") {
                self->m_workspace->openConversation(ref.id, ref.name);
                return;
            }
    });
}

#include "machinereporter.h"

#include <QDateTime>
#include <QPointer>
#include <QRegularExpression>
#include <QUuid>
#include <memory>

#include "folderlinks.h"
#include "machinemodels.h"
#include "session.h"

namespace {

const char *kIdKey = "machine/id";

// The API's MACHINE_ID_PATTERN: a lowercase UUID.
bool validId(const QString &id) {
    static const QRegularExpression pattern("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
    return pattern.match(id).hasMatch();
}

bool isSeparator(QChar c) {
    return c == '-' || c == '_' || c == '.' || c == ' ';
}

// Takes the user name out of the text: as a whole token for a short name (taking "al" out of "arch-laptop"
// would only garble it), anywhere for a longer one, ignoring the case.
QString withoutUser(const QString &text, const QString &user) {
    const QString name = user.trimmed();
    if (name.isEmpty())
        return text;
    if (name.size() >= 3) {
        QString out = text;
        out.remove(name, Qt::CaseInsensitive);
        return out;
    }
    // Walk the words, keep the separators between them as they are.
    QString out;
    int start = 0;
    for (int i = 0; i <= text.size(); ++i) {
        if (i == text.size() || isSeparator(text.at(i))) {
            const QString word = text.mid(start, i - start);
            if (word.compare(name, Qt::CaseInsensitive) != 0)
                out += word;
            if (i < text.size())
                out += text.at(i);
            start = i + 1;
        }
    }
    return out;
}

// The API's MACHINE_NAME_PATTERN: letters and digits first, then also space . _ ( ) ' ’ -.
bool allowed(QChar c, bool first) {
    if (c.isLetterOrNumber())
        return true;
    return !first && (c == ' ' || c == '.' || c == '_' || c == '(' || c == ')' || c == '\'' || c == QChar(0x2019) || c == '-');
}

} // namespace

QString MachineReporter::nameFor(const QString &hostName, const QString &systemUser) {
    // The user name goes first (it may have a dot of its own), then the host name only: a domain after
    // the first dot ("pc.lan") is network layout, not a name.
    QString text = withoutUser(hostName, systemUser).section('.', 0, 0);
    QString clean;
    for (const QChar c : text)
        clean += allowed(c, clean.isEmpty()) ? c : QChar(' ');
    // Tidy what taking the user out leaves: separators at the ends, runs of separators.
    clean.replace(QRegularExpression("[\\s_-]{2,}"), " ");
    while (!clean.isEmpty() && !clean.front().isLetterOrNumber())
        clean.remove(0, 1);
    while (!clean.isEmpty() && isSeparator(clean.back()))
        clean.chop(1);
    clean = clean.simplified().left(kMaxNameLength).trimmed();
    return clean.isEmpty() ? QString::fromUtf8(kFallbackName) : clean;
}

MachineReporter::MachineReporter(ApiClient *api, Session *session, QSettings *settings, Identity identity,
                                 QList<MachineProgram> programs, QObject *parent)
    : QObject(parent), m_api(api), m_session(session), m_settings(settings), m_identity(std::move(identity)),
      m_programs(std::move(programs)) {
    m_machineId = m_settings->value(kIdKey).toString();
    if (!validId(m_machineId)) {
        m_machineId = QUuid::createUuid().toString(QUuid::WithoutBraces).toLower();
        m_settings->setValue(kIdKey, m_machineId);
    }
    m_report.name = nameFor(m_identity.hostName, m_identity.systemUser);
    m_report.os = QStringLiteral("linux");
    m_report.appVersion = m_identity.appVersion;
    m_heartbeat.setInterval(kHeartbeatMs);
    connect(&m_heartbeat, &QTimer::timeout, this, &MachineReporter::beat);
    m_heartbeat.start();
    m_soon.setSingleShot(true);
    m_soon.setInterval(kSoonMs);
    connect(&m_soon, &QTimer::timeout, this, &MachineReporter::send);
    connect(m_session, &Session::stateChanged, this, &MachineReporter::onSession);
    connect(m_session, &Session::userChanged, this, &MachineReporter::onSession);
    onSession();
}

void MachineReporter::onSession() {
    const bool signedIn = m_session->state() == "signedIn";
    const bool justSignedIn = signedIn && !m_wasSignedIn;
    m_wasSignedIn = signedIn;
    if (!signedIn)
        m_toldModels.reset();
    if (justSignedIn)
        probe();
}

void MachineReporter::refresh() {
    if (m_session->state() == "signedIn")
        probe();
}

void MachineReporter::beat() {
    if (m_session->state() != "signedIn" || m_stopped)
        return;
    // The programs are looked at again only now and then; the beat in between is the same body, a sign of life.
    if (!m_probed || QDateTime::currentMSecsSinceEpoch() - m_probedAt >= m_probeEvery)
        probe();
    else
        send();
}

// Asks every program of the list what state it is in, then sends. A probe that is already running takes
// the new request into itself (one call at a time).
void MachineReporter::probe() {
    if (m_stopped || m_probing)
        return;
    m_probing = true;
    struct Collect {
        QList<MachineProgramReport> found;
        int left = 0;
    };
    auto collect = std::make_shared<Collect>();
    collect->left = m_programs.size();
    collect->found.resize(m_programs.size());
    // A probe is a process and a report is a request: either may answer after the window closed.
    auto finish = [self = QPointer<MachineReporter>(this), collect] {
        if (!self)
            return;
        self->m_probing = false;
        self->m_report.programs.clear();
        for (const MachineProgramReport &found : std::as_const(collect->found))
            if (!found.state.isEmpty()) // no state the API knows: the program is left out
                self->m_report.programs << found;
        self->m_probed = true;
        self->m_probedAt = QDateTime::currentMSecsSinceEpoch();
        self->send();
    };
    if (m_programs.isEmpty()) {
        finish();
        return;
    }
    for (int i = 0; i < m_programs.size(); ++i) {
        const QString id = m_programs.at(i).id;
        m_programs.at(i).probe([id, i, collect, finish](const MachineProgramReport &found) {
            MachineProgramReport report = found;
            report.program = id; // the list decides the id, not the probe
            collect->found[i] = report;
            if (--collect->left == 0)
                finish();
        });
    }
}

// Per person: the API counts the requests of each person's computer, and another person may sign in to this app.
QString MachineReporter::handledKey() const {
    return QStringLiteral("machine/handledRequest/") + m_session->userId();
}

void MachineReporter::setModels(MachineModels *models) {
    m_models = models;
    connect(m_models, &MachineModels::moved, this, &MachineReporter::sendSoon);
}

void MachineReporter::setLinks(const FolderLinks *links) {
    m_links = links;
    // `changed` also follows the tab in front: only another list of projects is worth a report.
    connect(m_links, &FolderLinks::changed, this, [this] {
        if (m_session->state() == "signedIn" && linkedProjects() != m_report.linkedProjectIds)
            sendSoon();
    });
}

QStringList MachineReporter::linkedProjects() const {
    QStringList ids = m_links->linkedFolders().keys();
    ids.sort();
    return ids.mid(0, kMaxLinkedProjects);
}

void MachineReporter::sendSoon() {
    if (!m_soon.isActive())
        m_soon.start();
}

void MachineReporter::deal(const QList<MachineModelRequest> &requests) {
    if (!m_models)
        return;
    qint64 handled = m_settings->value(handledKey(), 0).toLongLong();
    bool dealt = false;
    for (const MachineModelRequest &request : requests) {
        if (request.id <= handled) // told again because the confirmation did not get there: done already
            continue;
        m_models->fulfil(request);
        handled = request.id;
        m_settings->setValue(handledKey(), handled);
        dealt = true;
    }
    if (dealt)
        sendSoon();
}

void MachineReporter::send() {
    if (m_stopped || !m_probed || m_session->state() != "signedIn")
        return;
    if (m_inFlight) {
        m_again = true;
        return;
    }
    m_inFlight = true;
    m_again = false;
    if (m_models) {
        m_report.models = m_models->report();
        m_report.handledRequestId = m_settings->value(handledKey(), 0).toLongLong();
    }
    if (m_links)
        m_report.linkedProjectIds = linkedProjects();
    const QString user = m_session->userId();
    QStringList ready;
    for (const MachineModelReport &model : std::as_const(m_report.models))
        if (model.state == QLatin1String("ready"))
            ready << model.id;
    m_api->reportMachine(m_machineId, m_report, [self = QPointer<MachineReporter>(this), user, ready](const ApiReply<MachineReportResult> &reply) {
        if (!self)
            return;
        self->m_inFlight = false;
        if (reply.error.kind == ApiError::Invalid && !reply.ok()) {
            self->m_stopped = true; // the app and the API disagree about the body: repeating it helps nobody
            return;
        }
        if (self->m_again)
            self->sendSoon();
        // An answer that comes after the person left (or another one came in) asks nothing of this computer.
        if (reply.ok() && self->m_session->state() == "signedIn" && self->m_session->userId() == user) {
            if (self->m_toldModels != ready) {
                self->m_toldModels = ready;
                emit self->modelsTold();
            }
            self->deal(reply.value.requests);
        }
        // 401: the session's own flow signs in again and `onSession` reports. Anything else: the next beat.
    });
}

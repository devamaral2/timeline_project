#pragma once

#include <QList>
#include <QObject>
#include <QSettings>
#include <QString>
#include <QTimer>
#include <functional>

#include "apiclient.h"

class Session;

// One program this app can talk to, as the reporter sees it: an id of the API's contract ("claude") and a
// probe that says what state it is in (installed? signed in? which version?). The list is given to the
// reporter; it reports only programs in it, so a program the app cannot talk to is never reported. A probe that answers with an
// empty state leaves its program out of the report.
struct MachineProgram {
    QString id;
    std::function<void(std::function<void(const MachineProgramReport &)>)> probe;
};

// Tells the API which computer this is and which programs it has (ticket 526, ADR 0090): one object for the
// window, next to `LocalChatReporter`. It reports
//
//  - when the person signs in (the app opens already signed in, or the sign-in comes later);
//  - when a probe finds something changed (a program installed, signed in, updated), checked about every
//    five minutes and whenever `refresh()` is called;
//  - on a heartbeat (a minute): the same report again is the sign of life, and the API turns the computer
//    off in the person's list after three minutes of silence.
//
// What leaves is only the machine id (random, made once and kept here), a name with the system user name
// taken out, the operating system, the version of the app and, per program, its state and version token. Never a
// credential, an account, a plan, or a path (`MachineReport` has no field for any of them).
//
// One call at a time. A 401 waits for the session (the app's own expiry flow); a 400 means the app and the
// API disagree about the body, so it stops for this run instead of repeating it; anything else is tried
// again on the next beat (a 409 `machine_limit_reached` too: the person may remove one meanwhile).
class MachineReporter : public QObject {
    Q_OBJECT

public:
    struct Identity {
        QString hostName;   // what the system calls this computer
        QString systemUser; // the login name of whoever runs the app: it never leaves the computer
        QString appVersion;
    };

    MachineReporter(ApiClient *api, Session *session, QSettings *settings, Identity identity,
                    QList<MachineProgram> programs, QObject *parent = nullptr);

    // The id of this computer: a random UUID made on the first run and kept in the settings.
    QString machineId() const { return m_machineId; }
    // The name the API gets: the host name without the system user name, trimmed to what the API accepts.
    static QString nameFor(const QString &hostName, const QString &systemUser);
    // What would be sent now, from the last probe (empty before the first probe).
    MachineReport currentReport() const { return m_report; }

    // Look at the programs again and report (the person just signed in to one, say).
    void refresh();

    // The sign-of-life interval and the time before the programs are looked at again (tests shorten them).
    void setHeartbeatInterval(int milliseconds) { m_heartbeat.setInterval(milliseconds); }
    void setProbeInterval(int milliseconds) { m_probeEvery = milliseconds; }
    static constexpr int kHeartbeatMs = 60 * 1000;
    static constexpr int kProbeMs = 5 * 60 * 1000;
    static constexpr int kMaxNameLength = 40;
    static constexpr const char *kFallbackName = "Meu computador";

private:
    void beat();
    void onSession();
    void probe();
    void send();

    ApiClient *m_api;
    Session *m_session;
    QSettings *m_settings;
    Identity m_identity;
    QList<MachineProgram> m_programs;
    QString m_machineId;
    MachineReport m_report;
    bool m_probed = false;
    bool m_probing = false;
    bool m_inFlight = false;
    bool m_stopped = false; // the API refused the body (400): not again in this run
    bool m_wasSignedIn = false;
    int m_probeEvery = kProbeMs;
    qint64 m_probedAt = 0;
    QTimer m_heartbeat;
};

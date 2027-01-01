#include <QJsonDocument>
#include <QSettings>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "claudeagent.h"
#include "fakeapiclient.h"
#include "fakeclaudecode.h"
#include "folderlinks.h"
#include "machineprograms.h"
#include "machinereporter.h"
#include "session.h"
#include "sessionstore.h"

namespace {

const char *kBase = "https://fake.invalid";
const QRegularExpression kUuid("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");

// What a probe answers; the test changes it between beats.
struct Probed {
    QString state = "ready";
    QString version = "2.1.337";
    int asked = 0;
};

MachineProgram program(const QString &id, Probed *probed) {
    return {id, [probed, id](std::function<void(const MachineProgramReport &)> done) {
                ++probed->asked;
                done({id, probed->state, probed->state == "missing" ? QString() : probed->version});
            }};
}

struct Rig {
    QTemporaryDir dir;
    FakeApiClient api{kBase};
    MemorySessionStore store;
    QSettings settings{dir.filePath("settings.ini"), QSettings::IniFormat};
    Session session{&api, &store, &settings, kBase};
    Probed claude;
    std::unique_ptr<MachineReporter> reporter;

    explicit Rig(const QString &hostName = "meu-pc", const QString &user = "someone") {
        api.setAccount({"01USER", "me@x.io", "Me"}, "right");
        reporter = std::make_unique<MachineReporter>(
            &api, &session, &settings, MachineReporter::Identity{hostName, user, "0.1.0"},
            QList<MachineProgram>{program("claude", &claude)});
        reporter->setHeartbeatInterval(40);
        reporter->setProbeInterval(100000); // the beats in these tests are heartbeats, not new probes
    }
    void signIn() {
        session.login("me@x.io", "right");
        QTRY_COMPARE(session.state(), QString("signedIn"));
    }
    int reports() const { return int(api.machineReports().size()); }
};

} // namespace

class MachineReporterTests : public QObject {
    Q_OBJECT

private slots:
    // ---- Name: the system user never leaves ----

    void theNameDoesNotCarryTheSystemUser() {
        QCOMPARE(MachineReporter::nameFor("mariana-desktop", "mariana"), QString("desktop"));
        QCOMPARE(MachineReporter::nameFor("Mariana_PC", "mariana"), QString("PC"));
        QCOMPARE(MachineReporter::nameFor("desktop-de-mariana", "mariana"), QString("desktop-de"));
        QCOMPARE(MachineReporter::nameFor("MARIANASILVA-note", "marianasilva"), QString("note"));
        // the user name has a dot of its own, the host name starts with its first part
        QCOMPARE(MachineReporter::nameFor("maria.silva-pc", "maria.silva"), QString("pc"));
    }

    void aShortUserNameOnlyGoesWhenItIsAWholeWord() {
        QCOMPARE(MachineReporter::nameFor("arch-laptop", "al"), QString("arch-laptop"));
        QCOMPARE(MachineReporter::nameFor("al-laptop", "al"), QString("laptop"));
    }

    void theNameIsTheHostNameWithoutItsDomainAndWithinTheLimits() {
        QCOMPARE(MachineReporter::nameFor("estudio.lan.example", "x"), QString("estudio"));
        QCOMPARE(MachineReporter::nameFor(QString(80, 'a'), "x").size(), int(MachineReporter::kMaxNameLength));
    }

    void aNameThatIsOnlyTheUserFallsBackToANeutralOne() {
        QCOMPARE(MachineReporter::nameFor("mariana", "mariana"), QString(MachineReporter::kFallbackName));
        QCOMPARE(MachineReporter::nameFor("", "mariana"), QString(MachineReporter::kFallbackName));
        QCOMPARE(MachineReporter::nameFor("@@@", "x"), QString(MachineReporter::kFallbackName));
    }

    void aNameNeverHasWhatTheAPIRefuses() {
        const QRegularExpression pattern("^[\\p{L}\\p{N}][\\p{L}\\p{N} ._()'\\x{2019}-]*$");
        for (const QString &host : QStringList{"a/b\\c:d@e", "  -x-  ", "caf\u00e9-s\u00e3o", "(x)", "mariana's pc"}) {
            const QString name = MachineReporter::nameFor(host, "mariana");
            QVERIFY2(pattern.match(name).hasMatch(), qPrintable(host + " -> " + name));
            QVERIFY(name.size() <= MachineReporter::kMaxNameLength);
            QCOMPARE(name, name.trimmed());
        }
    }

    // ---- The id ----

    void theIdIsARandomUuidKeptBetweenRuns() {
        Rig first;
        QVERIFY(kUuid.match(first.reporter->machineId()).hasMatch());
        MachineReporter again(&first.api, &first.session, &first.settings, {"meu-pc", "someone", "0.1.0"}, {});
        QCOMPARE(again.machineId(), first.reporter->machineId());
        Rig other;
        QVERIFY(other.reporter->machineId() != first.reporter->machineId());
    }

    void anIdThatIsNotAUuidIsMadeAgain() {
        Rig rig;
        rig.settings.setValue("machine/id", "mariana-desktop");
        MachineReporter again(&rig.api, &rig.session, &rig.settings, {"meu-pc", "someone", "0.1.0"}, {});
        QVERIFY(kUuid.match(again.machineId()).hasMatch());
    }

    // ---- When it reports ----

    void nothingIsReportedBeforeTheSignIn() {
        Rig rig;
        QTest::qWait(150);
        QCOMPARE(rig.reports(), 0);
        QCOMPARE(rig.claude.asked, 0);
    }

    void itReportsWhenThePersonSignsIn() {
        Rig rig("mariana-desktop", "mariana");
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 1);
        const auto call = rig.api.machineReports().first();
        QCOMPARE(call.machineId, rig.reporter->machineId());
        QCOMPARE(call.report.name, QString("desktop"));
        QCOMPARE(call.report.os, QString("linux"));
        QCOMPARE(call.report.appVersion, QString("0.1.0"));
        QCOMPARE(call.report.programs.size(), 1);
        QCOMPARE(call.report.programs.first().program, QString("claude"));
        QCOMPARE(call.report.programs.first().state, QString("ready"));
        QCOMPARE(call.report.programs.first().version, QString("2.1.337"));
    }

    void theHeartbeatReportsTheSameComputerAgain() {
        Rig rig;
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 3);
        for (const auto &call : rig.api.machineReports()) {
            QCOMPARE(call.machineId, rig.reporter->machineId());
            QCOMPARE(call.report.toJson(), rig.api.machineReports().first().report.toJson());
        }
        // The programs were not looked at again for each beat.
        QCOMPARE(rig.claude.asked, 1);
    }

    void aChangeFoundByTheNextLookIsReportedAtOnce() {
        Rig rig;
        rig.reporter->setProbeInterval(0);
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 1);
        rig.claude.state = "signed_out";
        QTRY_COMPARE(rig.api.machineReports().last().report.programs.first().state, QString("signed_out"));
    }

    void refreshLooksAtThePrograms() {
        Rig rig;
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 1);
        rig.claude.state = "missing";
        rig.reporter->refresh();
        QTRY_COMPARE(rig.api.machineReports().last().report.programs.first().state, QString("missing"));
        // not installed: no version
        QVERIFY(rig.api.machineReports().last().report.programs.first().version.isEmpty());
        QVERIFY(rig.api.machineReports().last().report.toJson().value("programs").toArray().first().toObject().value("version").isNull());
    }

    void nothingIsReportedAfterTheSignOut() {
        Rig rig;
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 1);
        rig.session.logout();
        QTRY_COMPARE(rig.session.state(), QString("signedOut"));
        const int before = rig.reports();
        QTest::qWait(150);
        QCOMPARE(rig.reports(), before);
    }

    // ---- Only the programs it can talk to ----

    void onlyTheProgramsOfTheListAreReported() {
        Rig rig;
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 1);
        QStringList ids;
        for (const MachineProgramReport &report : rig.api.machineReports().first().report.programs)
            ids << report.program;
        QCOMPARE(ids, QStringList{"claude"});
    }

    void theListDecidesTheProgramIdNotTheProbe() {
        Rig rig;
        MachineReporter reporter(&rig.api, &rig.session, &rig.settings, {"meu-pc", "someone", "0.1.0"},
                                 {{"codex", [](std::function<void(const MachineProgramReport &)> done) {
                                       done({"claude", "ready", "1.0"});
                                   }}});
        rig.signIn();
        QTRY_VERIFY(!rig.api.machineReports().isEmpty());
        bool found = false;
        for (const auto &call : rig.api.machineReports())
            found = found || call.report.programs.first().program == "codex";
        QVERIFY(found);
    }

    // ---- What the API says ----

    void aRefusedBodyIsNotRepeated() {
        Rig rig;
        rig.api.failNext("reportMachine", {ApiError::Invalid, 400, 0, "invalid"}, 5);
        rig.signIn();
        QTRY_COMPARE(rig.reports(), 1);
        QTest::qWait(250);
        QCOMPARE(rig.reports(), 1);
    }

    void aFailureIsTriedAgainOnTheNextBeat() {
        Rig rig;
        rig.api.failNext("reportMachine", {ApiError::Unavailable, 503, 0, ""}, 1);
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 2);
    }

    void anAnswerThatArrivesAfterTheReporterIsGoneIsIgnored() {
        Rig rig;
        rig.signIn();
        std::function<void(const MachineProgramReport &)> late;
        auto reporter = std::make_unique<MachineReporter>(
            &rig.api, &rig.session, &rig.settings, MachineReporter::Identity{"meu-pc", "someone", "0.1.0"},
            QList<MachineProgram>{{"claude", [&late](auto done) { late = std::move(done); }}});
        QVERIFY(late);
        rig.reporter.reset();
        reporter.reset();
        const int before = rig.reports();
        late({"claude", "ready", "2.1.337"});
        QTest::qWait(60); // and the report the first one had sent answers to nobody
        QCOMPARE(rig.reports(), before);
    }

    void theLimitIsTriedAgainOnTheNextBeat() {
        Rig rig;
        rig.api.failNext("reportMachine", {ApiError::Conflict, 409, 0, "machine_limit_reached"}, 1);
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 2);
    }

    // ---- What leaves the computer ----

    void theBodyHasNoFieldBeyondTheContract() {
        Rig rig("mariana-desktop", "mariana");
        rig.signIn();
        QTRY_VERIFY(rig.reports() >= 1);
        const QJsonObject body = rig.api.machineReports().first().report.toJson();
        QCOMPARE(body.keys(), (QStringList{"appVersion", "handledRequestId", "models", "name", "os", "programs"}));
        for (const QJsonValue &program : body.value("programs").toArray())
            QCOMPARE(program.toObject().keys(), (QStringList{"program", "state", "version"}));
        const QString text = QString::fromUtf8(QJsonDocument(body).toJson());
        QVERIFY(!text.contains("mariana", Qt::CaseInsensitive));
        QVERIFY(!text.contains('/'));
        QVERIFY(!text.contains("@"));
    }

    // ADR 0103: which projects have a folder here, so the web can say it. Another tab in front is not news.
    void theProjectsWithAFolderAreToldWithoutThePath() {
        Rig rig;
        rig.reporter->setHeartbeatInterval(100000);
        rig.reporter->setSoonInterval(10);
        FolderLinks links(&rig.session, nullptr, &rig.settings);
        rig.reporter->setLinks(&links);
        rig.signIn();
        QTRY_COMPARE(rig.reports(), 1);
        const auto told = [&rig] { return rig.api.machineReports().last().report.toJson().value("linkedProjectIds"); };
        QCOMPARE(told(), QJsonValue(QJsonArray()));

        QVERIFY(links.link("01B", rig.dir.path()));
        QVERIFY(links.link("01A", rig.dir.path()));
        QTRY_COMPARE(told(), QJsonValue(QJsonArray{"01A", "01B"}));
        QVERIFY(!QJsonDocument(rig.api.machineReports().last().report.toJson()).toJson().contains(rig.dir.path().toUtf8()));

        const int before = rig.reports();
        links.refresh();
        QTest::qWait(60);
        QCOMPARE(rig.reports(), before);

        links.unlink("01B");
        QTRY_COMPARE(told(), QJsonValue(QJsonArray{"01A"}));
    }

    // ---- The Claude adapter ----

    void theClaudeProbeMapsTheSetupState() {
        FakeClaudeCode code;
        ClaudeAgentClient client(&code);
        const MachineProgram claude = MachinePrograms::of(&client);
        QCOMPARE(claude.id, QString("claude"));
        auto probe = [&]() -> MachineProgramReport {
            MachineProgramReport got;
            bool done = false;
            claude.probe([&](const MachineProgramReport &report) {
                got = report;
                done = true;
            });
            QTest::qWaitFor([&] { return done; });
            return got;
        };
        code.setSetup(ClaudeSetup::Ready, "2.1.337 (Claude Code)");
        MachineProgramReport ready = probe();
        QCOMPARE(ready.state, QString("ready"));
        QCOMPARE(ready.version, QString("2.1.337"));
        code.setSetup(ClaudeSetup::NotLoggedIn, "2.1.337 (Claude Code)");
        QCOMPARE(probe().state, QString("signed_out"));
        QCOMPARE(probe().version, QString("2.1.337"));
        code.setSetup(ClaudeSetup::Missing, "");
        MachineProgramReport missing = probe();
        QCOMPARE(missing.state, QString("missing"));
        QVERIFY(missing.version.isEmpty());
    }

    void aVersionTheAppDoesNotOpenIsLeftOutOfTheReport() {
        // Neither ready, nor missing, nor waiting for a login: the person's list says nothing of it.
        class OldProgram : public AgentClient {
        public:
            QString program() const override { return "opencode"; }
            AgentSession *openSession(ClaudeConversation *, const AgentOpenOptions &, QObject *) override { return nullptr; }
            void checkSetup(std::function<void(const AgentSetup &)> done) override { done({AgentSetup::Unsupported, "9.9.9"}); }
        } old;
        FakeClaudeCode code;
        code.setSetup(ClaudeSetup::Ready, "2.1.337 (Claude Code)");
        ClaudeAgentClient client(&code);
        Rig rig;
        rig.signIn();
        MachineReporter both(&rig.api, &rig.session, &rig.settings, {"meu-pc", "someone", "0.1.0"},
                             {MachinePrograms::of(&client), MachinePrograms::of(&old)});
        QTRY_VERIFY(!both.currentReport().programs.isEmpty());
        QCOMPARE(both.currentReport().programs.size(), 1);
        QCOMPARE(both.currentReport().programs.first().program, QString("claude"));
    }

    void theVersionIsOnlyTheToken() {
        QCOMPARE(MachinePrograms::versionToken("2.1.337 (Claude Code)"), QString("2.1.337"));
        QCOMPARE(MachinePrograms::versionToken("  0.4.0-beta.1\n"), QString("0.4.0-beta.1"));
        QCOMPARE(MachinePrograms::versionToken("/home/ana/bin/claude 1.0"), QString());
        QCOMPARE(MachinePrograms::versionToken(""), QString());
        QCOMPARE(MachinePrograms::versionToken(QString(40, '1')), QString());
    }
};

QTEST_MAIN(MachineReporterTests)
#include "machinereporter_tests.moc"

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

#include "acpclient.h"
#include "opencodefake.h"

// The wire under every ACP program (ADR 0089): calls matched with their answers, what the program asks and tells, the end of the
// process. Against the fake opencode of the tests, with a script per case.
class AcpClientTests : public QObject {
    Q_OBJECT

    struct Rig {
        QTemporaryDir dir;
        QString log;
        QString script;
        std::unique_ptr<AcpClient> client;

        void start(const QJsonObject &scenario, const QMap<QString, QString> &more = {}) {
            log = dir.filePath("log.jsonl");
            script = dir.filePath("script.json");
            QFile file(script);
            QVERIFY(file.open(QIODevice::WriteOnly));
            file.write(QJsonDocument(scenario).toJson());
            file.close();
            QMap<QString, QString> variables{{"FAKE_OPENCODE_LOG", log}, {"FAKE_OPENCODE_SCRIPT", script}};
            for (auto it = more.cbegin(); it != more.cend(); ++it)
                variables.insert(it.key(), it.value());
            const QString exe = fakeOpencodeWith(dir.path(), variables);
            QVERIFY(!exe.isEmpty());
            QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
            client = std::make_unique<AcpClient>(exe, QStringList{"acp"}, env, dir.path());
        }
    };

    struct Answer {
        bool arrived = false;
        QJsonValue result;
        QJsonObject error;
    };
    static AcpClient::Reply into(Answer &answer) {
        return [&answer](const QJsonValue &result, const QJsonObject &error) {
            answer.arrived = true;
            answer.result = result;
            answer.error = error;
        };
    }

private slots:
    void aCallIsAnsweredAndTheProgramLeavesWhenItsInputCloses() {
        Rig rig;
        rig.start({});
        QSignalSpy finished(rig.client.get(), &AcpClient::finished);
        Answer init;
        rig.client->call("initialize", {{"protocolVersion", 1}, {"clientCapabilities", QJsonObject()}}, into(init));
        QTRY_VERIFY_WITH_TIMEOUT(init.arrived, 15000);
        QVERIFY(init.error.isEmpty());
        QCOMPARE(init.result.toObject().value("agentInfo").toObject().value("version").toString(), QString("2.6.3"));
        QVERIFY(rig.client->alive());
        QVERIFY(rig.client->pid() > 0);
        rig.client->closeInput();
        QTRY_COMPARE_WITH_TIMEOUT(finished.count(), 1, 15000);
        QCOMPARE(finished.first().at(0).toInt(), 0);
        QVERIFY(!rig.client->alive());
        QVERIFY(rig.client->hasFinished());
    }

    void aJsonRpcErrorReachesTheCaller() {
        Rig rig;
        rig.start({{"newError", QJsonObject{{"code", -32000}, {"message", "Authentication required"}}}});
        Answer made;
        rig.client->call("session/new", {{"cwd", rig.dir.path()}, {"mcpServers", QJsonArray()}}, into(made));
        QTRY_VERIFY_WITH_TIMEOUT(made.arrived, 15000);
        QCOMPARE(made.error.value("code").toInt(), -32000);
        QCOMPARE(made.error.value("message").toString(), QString("Authentication required"));
        rig.client->terminate();
    }

    void whatTheProgramAsksIsAnsweredByTheHostAndWhatItTellsComesBeforeTheEnd() {
        Rig rig;
        const QJsonObject permission{
            {"toolCall", QJsonObject{{"toolCallId", "call_1"}, {"title", "Run a command"}, {"kind", "execute"}}},
            {"options", QJsonArray{QJsonObject{{"optionId", "once"}, {"kind", "allow_once"}, {"name", "Allow once"}},
                                   QJsonObject{{"optionId", "reject"}, {"kind", "reject_once"}, {"name", "Reject"}}}}};
        const QJsonObject script{
            {"turns", QJsonArray{QJsonObject{
                          {"steps", QJsonArray{
                                        QJsonObject{{"update", QJsonObject{{"sessionUpdate", "agent_message_chunk"},
                                                                           {"content", QJsonObject{{"type", "text"}, {"text", "ola"}}}}}},
                                        QJsonObject{{"permission", permission},
                                                    {"onSelected", QJsonObject{{"reject", QJsonArray{QJsonObject{{"result", QJsonObject{{"stopReason", "end_turn"}}}}}}}}}}}}}}};
        rig.start(script);
        QSignalSpy requests(rig.client.get(), &AcpClient::request);
        QSignalSpy notes(rig.client.get(), &AcpClient::notification);
        Answer made;
        rig.client->call("session/new", {{"cwd", rig.dir.path()}, {"mcpServers", QJsonArray()}}, into(made));
        QTRY_VERIFY_WITH_TIMEOUT(made.arrived, 15000);
        const QString session = made.result.toObject().value("sessionId").toString();
        QVERIFY(!session.isEmpty());
        Answer prompted;
        rig.client->call("session/prompt", {{"sessionId", session}, {"prompt", QJsonArray{QJsonObject{{"type", "text"}, {"text", "x"}}}}}, into(prompted));
        QTRY_COMPARE_WITH_TIMEOUT(requests.count(), 1, 15000);
        QCOMPARE(requests.first().at(1).toString(), QString("session/request_permission"));
        const QJsonObject asked = requests.first().at(2).toJsonObject();
        QCOMPARE(asked.value("toolCall").toObject().value("toolCallId").toString(), QString("call_1"));
        QVERIFY(!prompted.arrived); // it waits for the host
        rig.client->respond(requests.first().at(0).toJsonValue(),
                            {{"outcome", QJsonObject{{"outcome", "selected"}, {"optionId", "reject"}}}});
        QTRY_VERIFY_WITH_TIMEOUT(prompted.arrived, 15000);
        QCOMPARE(prompted.result.toObject().value("stopReason").toString(), QString("end_turn"));
        bool saidOla = false;
        for (const QList<QVariant> &note : notes)
            if (note.at(0).toString() == "session/update" &&
                note.at(1).toJsonObject().value("update").toObject().value("sessionUpdate").toString() == "agent_message_chunk")
                saidOla = true;
        QVERIFY(saidOla);
        // What the program was told is what the host chose, and nothing ran: the fake logs the outcome it got.
        bool outcome = false;
        for (const QJsonObject &entry : opencodeLog(rig.log))
            if (entry.value("outcome").toString() == "reject")
                outcome = true;
        QVERIFY(outcome);
        rig.client->terminate();
    }

    void aNotificationIsWrittenWithoutAnId() {
        Rig rig;
        rig.start({});
        Answer init;
        rig.client->call("initialize", {{"protocolVersion", 1}}, into(init));
        QTRY_VERIFY_WITH_TIMEOUT(init.arrived, 15000);
        rig.client->notify("session/cancel", {{"sessionId", "ses_x"}});
        QTRY_VERIFY_WITH_TIMEOUT(
            [&] {
                for (const QJsonObject &entry : opencodeLog(rig.log)) {
                    const QJsonObject in = entry.value("in").toObject();
                    if (in.value("method").toString() == "session/cancel")
                        return !in.contains("id");
                }
                return false;
            }(),
            15000);
        rig.client->terminate();
    }

    void aProgramThatDiesAnswersEveryCallWithProcessExited() {
        Rig rig;
        rig.start({{"turns", QJsonArray{QJsonObject{{"steps", QJsonArray{QJsonObject{{"exit", 3}, {"stderr", "it broke"}}}}}}}});
        QSignalSpy finished(rig.client.get(), &AcpClient::finished);
        QSignalSpy stderrSeen(rig.client.get(), &AcpClient::stderrText);
        Answer prompted;
        rig.client->call("session/prompt", {{"sessionId", "ses_x"}, {"prompt", QJsonArray()}}, into(prompted));
        QTRY_VERIFY_WITH_TIMEOUT(prompted.arrived, 15000);
        QCOMPARE(prompted.error.value("code").toInt(), -1);
        QCOMPARE(prompted.error.value("message").toString(), QString("process_exited"));
        QTRY_COMPARE_WITH_TIMEOUT(finished.count(), 1, 15000);
        QCOMPARE(finished.first().at(0).toInt(), 3);
        QVERIFY(!stderrSeen.isEmpty());
        QVERIFY(stderrSeen.first().at(0).toString().contains("it broke"));
        // A call after the end is answered at once, never left waiting.
        Answer late;
        rig.client->call("initialize", {}, into(late));
        QTRY_VERIFY_WITH_TIMEOUT(late.arrived, 5000);
        QCOMPARE(late.error.value("message").toString(), QString("process_exited"));
    }

    void aProgramThatIsNotThereFailsToStartAndSaysSo() {
        QTemporaryDir dir;
        AcpClient client(dir.filePath("no-such-opencode"), {"acp"}, QProcessEnvironment::systemEnvironment(), dir.path());
        QSignalSpy finished(&client, &AcpClient::finished);
        Answer init;
        client.call("initialize", {}, into(init));
        QTRY_COMPARE_WITH_TIMEOUT(finished.count(), 1, 15000);
        QVERIFY(client.startFailed());
        QCOMPARE(finished.first().at(0).toInt(), -1);
        QVERIFY(init.arrived);
        QVERIFY(!client.alive());
    }

    void terminateEndsAProgramThatIgnoresItsInput() {
        Rig rig;
        rig.start({{"turns", QJsonArray{QJsonObject{{"steps", QJsonArray{QJsonObject{{"wait_cancel", true}}}}}}}});
        QSignalSpy finished(rig.client.get(), &AcpClient::finished);
        Answer prompted;
        rig.client->call("session/prompt", {{"sessionId", "ses_x"}, {"prompt", QJsonArray()}}, into(prompted));
        QTRY_VERIFY_WITH_TIMEOUT(rig.client->alive() && rig.client->pid() > 0, 15000);
        rig.client->terminate();
        QTRY_COMPARE_WITH_TIMEOUT(finished.count(), 1, 15000);
        QVERIFY(prompted.arrived);
        QVERIFY(!rig.client->alive());
    }
};

QTEST_GUILESS_MAIN(AcpClientTests)
#include "acpclient_tests.moc"

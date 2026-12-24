#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSysInfo>
#include <QRegularExpression>
#include <QTemporaryDir>
#include <QtTest>

#include "agentprograms.h"
#include "codexpolicy.h"

namespace {

QJsonObject load(const QString &relative) {
    QFile file(QFINDTESTDATA("fixtures/codex/" + relative));
    if (!file.open(QIODevice::ReadOnly))
        return {};
    return QJsonDocument::fromJson(file.readAll()).object();
}

// The `result` of a recorded answer of the real program.
QJsonObject real(const QString &name) {
    return load("real/" + name + ".json").value("result").toObject();
}

bool write(const QString &path, const QString &text) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(text.toUtf8()) >= 0;
}

} // namespace

// What makes the Codex of this computer ask, and what the app checks before it trusts that (ticket #529, ADR 0092). The recorded
// answers in fixtures/codex/real are the real program's own (0.180.0, fake provider, no network): the checks are run on them.
class CodexPolicyTests : public QObject {
    Q_OBJECT

private slots:
    // ---- The policy ----

    void thePolicyTheAppSendsIsTheOneTheProbeProved() {
        // tests/codex-probe/permission_probe.py reads the same file and proves, against the installed program, that nothing of the
        // configuration of the machine beats it. A change here without the proof is a change to something that was not tried.
        const QJsonObject proven = load("policy.json");
        QVERIFY(!proven.isEmpty());
        QCOMPARE(codex::policyDocument(), proven);
        QCOMPARE(codex::threadStartParams("/work", "").value("approvalPolicy").toString(), QString("untrusted"));
        QCOMPARE(codex::turnPolicy().value("sandboxPolicy").toObject().value("networkAccess").toBool(true), false);
        QCOMPARE(codex::turnPolicy().value("approvalsReviewer").toString(), QString("user"));
    }

    void theMessagesCarryTheFolderTheThreadAndTheModelOnlyWhenChosen() {
        const QJsonObject start = codex::threadStartParams("/work", "");
        QCOMPARE(start.value("cwd").toString(), QString("/work"));
        QVERIFY(!start.contains("model"));
        QCOMPARE(codex::threadStartParams("/work", "m1").value("model").toString(), QString("m1"));
        const QJsonObject resume = codex::threadResumeParams("th-1", "/work", "m1");
        QCOMPARE(resume.value("threadId").toString(), QString("th-1"));
        QCOMPARE(resume.value("approvalPolicy").toString(), QString("untrusted"));
        QCOMPARE(resume.value("model").toString(), QString("m1"));
    }

    void noModeThatSkipsQuestionsIsInAnyMessageTheAppSends() {
        for (const QJsonObject &message : {codex::threadStartParams("/w", ""), codex::threadResumeParams("t", "/w", ""), codex::turnPolicy()}) {
            const QString text = QString::fromUtf8(QJsonDocument(message).toJson());
            QVERIFY2(!text.contains("never") && !text.contains("danger") && !text.contains("onRequest") && !text.contains("onFailure"),
                     qPrintable(text));
        }
    }

    // ---- The echo of the program ----

    void theRealAnswersOfThreadStartAndResumeSayThePolicyIsInForce() {
        QCOMPARE(codex::echoReason(real("thread-start")), QString());
        QCOMPARE(codex::echoReason(real("thread-resume")), QString());
    }

    void anyOtherPolicyInTheEchoKeepsTheConversationFromOpening() {
        QJsonObject answer = real("thread-start");
        for (const QString key : {"approvalPolicy", "approvalsReviewer"}) {
            QJsonObject changed = answer;
            changed.insert(key, QString("never"));
            QCOMPARE(codex::echoReason(changed), QString("policy"));
        }
        QJsonObject open = answer;
        open.insert("sandbox", QJsonObject{{"type", "dangerFullAccess"}});
        QCOMPARE(codex::echoReason(open), QString("policy"));
        QJsonObject network = answer;
        network.insert("sandbox", QJsonObject{{"type", "workspaceWrite"}, {"networkAccess", true}});
        QCOMPARE(codex::echoReason(network), QString("policy"));
        QJsonObject profile = answer;
        profile.insert("activePermissionProfile", QJsonObject{{"id", "x"}});
        QCOMPARE(codex::echoReason(profile), QString("policy"));
        QCOMPARE(codex::echoReason({}), QString("policy")); // an answer that says nothing proves nothing
    }

    // ---- Hooks, MCP, rules ----

    void aPermissionRequestHookThatIsNotTrustedNeverRunsAndATrustedOneRefuses() {
        QCOMPARE(codex::hooksReason(real("hooks-list-untrusted")), QString());
        QCOMPARE(codex::hooksReason(real("hooks-list-trusted")), QString("hooks"));
        QCOMPARE(codex::hooksReason({}), QString());
        // A hook of another event does not decide a question.
        QJsonObject other = real("hooks-list-trusted");
        QJsonArray data = other.value("data").toArray();
        QJsonObject entry = data.first().toObject();
        QJsonArray hooks = entry.value("hooks").toArray();
        QJsonObject hook = hooks.first().toObject();
        hook.insert("eventName", "preToolUse");
        hooks.replace(0, hook);
        entry.insert("hooks", hooks);
        data.replace(0, entry);
        other.insert("data", data);
        QCOMPARE(codex::hooksReason(other), QString());
        // A managed one runs whatever the trust says.
        hook.insert("eventName", "permissionRequest");
        hook.insert("trustStatus", "managed");
        hooks.replace(0, hook);
        entry.insert("hooks", hooks);
        data.replace(0, entry);
        other.insert("data", data);
        QCOMPARE(codex::hooksReason(other), QString("hooks"));
    }

    void anMcpServerThatApprovesItsOwnToolsRefuses() {
        QCOMPARE(codex::mcpReason(real("config-read-mcp").value("config").toObject()), QString("mcp"));
        QCOMPARE(codex::mcpReason({}), QString());
        QCOMPARE(codex::mcpReason(QJsonObject{{"apps", QJsonObject{{"_default", QJsonObject{{"default_tools_approval_mode", "approve"}}}}}}), QString("mcp"));
        QCOMPARE(codex::mcpReason(QJsonObject{{"mcp_servers", QJsonObject{{"s", QJsonObject{{"default_tools_approval_mode", "prompt"}}}}}}),
                 QString());
        QCOMPARE(codex::mcpReason(QJsonObject{{"mcp_servers", QJsonObject{{"s", QJsonObject{{"tools", QJsonObject{{"t", QJsonObject{{"approval_mode", "approve"}}}}}}}}}}),
                 QString("mcp"));
    }

    void aRulesFileIsHarmlessOnlyWhenEveryRuleSaysPromptOrForbidden() {
        QVERIFY(codex::rulesTextIsHarmless(""));
        QVERIFY(codex::rulesTextIsHarmless("# nothing but a note\n"));
        QVERIFY(codex::rulesTextIsHarmless("prefix_rule(pattern=[\"rm\"], decision=\"forbidden\")\n"));
        QVERIFY(codex::rulesTextIsHarmless("prefix_rule(\n  pattern = [\"git\", \"push\"],\n  decision = \"prompt\",\n)\n# done\n"));
        QVERIFY(!codex::rulesTextIsHarmless("prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n"));
        QVERIFY(!codex::rulesTextIsHarmless("prefix_rule(pattern=[\"ls\"])\n")); // no decision is allow
        QVERIFY(!codex::rulesTextIsHarmless("prefix_rule(pattern=[\"ls\"], decision=\"prompt\", decision=\"allow\")\n"));
        QVERIFY(!codex::rulesTextIsHarmless("prefix_rule(pattern=[\"ls\"], decision=d)\n"));
        QVERIFY(!codex::rulesTextIsHarmless("prefix_rule(pattern=[\"ls\"], decision=\"prompt\"\n")); // not closed
        QVERIFY(!codex::rulesTextIsHarmless("x = 1\nprefix_rule(pattern=[\"ls\"], decision=\"prompt\")\n")); // anything else is code
        QVERIFY(!codex::rulesTextIsHarmless("prefix_rule(pattern=[\"a)\"], decision=\"allow\")\n"));
        QVERIFY(codex::rulesTextIsHarmless("prefix_rule(pattern=[\"a)\", 'b'], decision='prompt') # why\n"));
        QVERIFY(codex::rulesTextIsHarmless("prefix_rule(pattern=[[\"a\"], \"b\"], decision=\"prompt\", match=[\"decision\"])\n"));
    }

    void aDecisionThatIsNotTheRulesOwnDoesNotPassForIt_data() {
        QTest::addColumn<QString>("text");
        QTest::newRow("comment inside the call") << "prefix_rule(pattern=[\"ls\"], # decision=\"prompt\"\n)\n";
        QTest::newRow("string") << "prefix_rule(pattern=[\"ls\"], justification='decision=\"prompt\"')\n";
        QTest::newRow("escaped string") << "prefix_rule(pattern=[\"ls\"], justification=\"decision=\\\"prompt\\\"\")\n";
        QTest::newRow("string before an allow") << "prefix_rule(pattern=[\"prompt\"], decision=\"allow\")\n";
        QTest::newRow("triple quotes") << "prefix_rule(pattern=[\"\"\"a\"\"\"], decision=\"prompt\")\n";
        QTest::newRow("raw string") << "prefix_rule(pattern=[r\"a\\\"], decision=\"prompt\")\n";
        QTest::newRow("expression") << "prefix_rule(pattern=[\"ls\"], decision=\"prompt\" and \"allow\")\n";
        QTest::newRow("nested call") << "prefix_rule(pattern=[\"ls\"], decision=str(\"prompt\"))\n";
        QTest::newRow("second rule") << "prefix_rule(pattern=[\"a\"], decision=\"prompt\")\nprefix_rule(pattern=[\"ls\"])\n";
        QTest::newRow("another function") << "xprefix_rule(pattern=[\"a\"], decision=\"prompt\")\n";
    }
    void aDecisionThatIsNotTheRulesOwnDoesNotPassForIt() {
        QFETCH(QString, text);
        QVERIFY(!codex::rulesTextIsHarmless(text));
    }

    void aRulesFileThatIsHiddenTooBigOrBehindALinkIsSeen() {
        QTemporaryDir dir;
        const QString home = dir.filePath("home"), project = dir.filePath("real/project");
        QDir().mkpath(home);
        QDir().mkpath(project);
        const QString allow = "prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n";
        QVERIFY(write(project + "/.codex/rules/.x.rules", allow));
        QCOMPARE(codex::rulesReason(project, "", home, {}), QString("rules"));
        QVERIFY(QFile::remove(project + "/.codex/rules/.x.rules"));
        QVERIFY(write(project + "/.codex/rules/big.rules", QString("# note\n").repeated(160000) + allow));
        QCOMPARE(codex::rulesReason(project, "", home, {}), QString("rules"));
        QVERIFY(QFile::remove(project + "/.codex/rules/big.rules"));
        QVERIFY(write(dir.filePath("real/.codex/rules/p.rules"), allow));
        QVERIFY(QFile::link(project, dir.filePath("link")));
        QCOMPARE(codex::rulesReason(dir.filePath("link"), "", home, {}), QString("rules"));
    }

    void rulesInTheFoldersTheProgramReadsRefuseAndOthersDoNot() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        const QString home = dir.filePath("home");
        const QString project = dir.filePath("work/a/b");
        QDir().mkpath(project);
        QDir().mkpath(home);
        const QString system = dir.filePath("etc-rules");
        QCOMPARE(codex::rulesReason(project, "", home, system), QString());
        // A harmless file and a file that is not a rules file change nothing.
        QVERIFY(write(home + "/.codex/rules/default.rules", "prefix_rule(pattern=[\"rm\"], decision=\"forbidden\")\n"));
        QVERIFY(write(home + "/.codex/rules/notes.txt", "prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n"));
        QCOMPARE(codex::rulesReason(project, "", home, system), QString());
        // The rules of the person (default folder), of $CODEX_HOME, of the system, of the project and of each parent.
        QVERIFY(write(home + "/.codex/rules/more.rules", "prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n"));
        QCOMPARE(codex::rulesReason(project, "", home, system), QString("rules"));
        QVERIFY(QFile::remove(home + "/.codex/rules/more.rules"));
        QCOMPARE(codex::rulesReason(project, "", home, system), QString());
        const QString custom = dir.filePath("custom");
        QVERIFY(write(custom + "/rules/x.rules", "prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n"));
        QCOMPARE(codex::rulesReason(project, custom, home, system), QString("rules"));
        QCOMPARE(codex::rulesReason(project, "", home, system), QString()); // $CODEX_HOME replaces the default folder
        QVERIFY(write(system + "/x.rules", "prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n"));
        QCOMPARE(codex::rulesReason(project, "", home, system), QString("rules"));
        QVERIFY(QFile::remove(system + "/x.rules"));
        QVERIFY(write(dir.filePath("work/.codex/rules/p.rules"), "prefix_rule(pattern=[\"ls\"], decision=\"allow\")\n"));
        QCOMPARE(codex::rulesReason(project, "", home, system), QString("rules"));
        QCOMPARE(codex::rulesReason(dir.filePath("elsewhere"), "", home, system), QString());
    }

    // ---- Versions ----

    void theVersionIsReadFromTheProgramsOwnWords() {
        QCOMPARE(codex::parseVersion("codex-cli 0.180.0\n"), QString("0.180.0"));
        QCOMPARE(codex::parseVersion("codex-cli 0.181.2-alpha.3"), QString());
        QCOMPARE(codex::parseVersion("not a version"), QString());
        QCOMPARE(codex::parseVersion(""), QString());
        QCOMPARE(codex::versionFromUserAgent(real("initialize").value("userAgent").toString()), QString("0.180.0"));
        QCOMPARE(codex::versionFromUserAgent("candeia/0.180.0 (Linux 7.0; x86_64) xterm"), QString("0.180.0"));
        QCOMPARE(codex::versionFromUserAgent("garbage"), QString());
    }

    void onlyTheProvenMinorServesAnOlderOneIsToldToUpdateAndANewerOneIsNotTried() {
        QVERIFY(codex::versionServes("0.180.0"));
        QVERIFY(codex::versionServes("0.180.7"));
        QVERIFY(!codex::versionServes("0.179.9"));
        QVERIFY(!codex::versionServes("0.181.0"));
        QVERIFY(!codex::versionServes("1.180.0"));
        QVERIFY(!codex::versionServes(""));
        QVERIFY(codex::versionIsOlder("0.179.9"));
        QVERIFY(codex::versionIsOlder("0.9.0"));
        QVERIFY(!codex::versionIsOlder("0.180.0"));
        QVERIFY(!codex::versionIsOlder("0.181.0"));
        QVERIFY(!codex::versionIsOlder("1.0.0"));
        QVERIFY(!codex::versionIsOlder("")); // a version nobody could read is not "old"
    }

    // ---- The environment ----

    void onlyTheNamedVariablesReachTheProgramAndNoKeyOrToken() {
        QProcessEnvironment inherited;
        for (const QString name : {"PATH", "HOME", "USER", "LANG", "LC_ALL", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "CODEX_HOME", "HTTPS_PROXY",
                                    "PROVIDER_KEY_ONE", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN", "PROVIDER_KEY_TWO", "GITHUB_TOKEN",
                                    "CANDEIA_CODEX", "CODEX_SANDBOX", "SOME_SECRET"})
            inherited.insert(name, "x");
        const QProcessEnvironment env = codex::environment(inherited);
        const QStringList keys = env.keys();
        QCOMPARE((QSet<QString>(keys.begin(), keys.end())), (QSet<QString>{"PATH", "HOME", "USER", "LANG", "LC_ALL", "XDG_CONFIG_HOME", "CODEX_HOME", "HTTPS_PROXY"}));
    }

    // ---- Errors and items ----

    void theErrorsOfATurnAreToldInTheKindsTheWindowKnows() {
        QCOMPARE(codex::errorKind("unauthorized", ""), QString("auth"));
        QCOMPARE(codex::errorKind(QJsonObject{{"httpConnectionFailed", QJsonObject{{"httpStatusCode", 401}}}}, ""), QString("auth"));
        QCOMPARE(codex::errorKind("usageLimitExceeded", ""), QString("usage"));
        QCOMPARE(codex::errorKind("serverOverloaded", ""), QString("server"));
        QCOMPARE(codex::errorKind(QJsonObject{{"responseStreamConnectionFailed", QJsonObject{{"httpStatusCode", 502}}}}, ""), QString("network"));
        QCOMPARE(codex::errorKind(QJsonObject{{"other", QJsonObject{{"httpStatusCode", 503}}}}, ""), QString("server"));
        QCOMPARE(codex::errorKind("modelNotFound", ""), QString("model"));
        QCOMPARE(codex::errorKind("badRequest", ""), QString("request"));
        QCOMPARE(codex::errorKind(QJsonValue(), "boom"), QString("other"));
    }

    void onlyWhatDoesSomethingHereMustHaveBeenAllowed() {
        for (const QString type : {"commandExecution", "fileChange", "mcpToolCall", "dynamicToolCall", "imageGeneration", "collabAgentToolCall"})
            QVERIFY2(codex::itemNeedsApproval(type), qPrintable(type));
        for (const QString type : {"userMessage", "agentMessage", "reasoning", "webSearch", "imageView", "plan", "contextCompaction", ""})
            QVERIFY2(!codex::itemNeedsApproval(type), qPrintable(type));
    }

    // ---- The list of programs ----

    void codexIsInTheListWithItsNamesAndCommands() {
        const AgentProgram *program = AgentPrograms::find("codex");
        QVERIFY(program);
        QCOMPARE(program->name, QString("Codex"));
        QCOMPARE(program->label, QString("Codex (local)"));
        QCOMPARE(program->executable, QString("codex"));
        QCOMPARE(program->pathVariable, QString("CANDEIA_CODEX"));
        QCOMPARE(program->loginCommand, QString("codex login"));
        QVERIFY(!program->startOptions);
        QVERIFY(!program->appMakesSessionId); // the program makes the id of its thread
        // The update command installs a version the app opens: the proven minor, not `latest`.
        QVERIFY2(program->updateCommand.endsWith("@" + codex::provenVersions().last()), qPrintable(program->updateCommand));
    }

    // ---- What was recorded ----

    void noRecordedAnswerCarriesAPathOrANameOfThisMachine() {
        // The fixtures are published with the repository: nothing of the machine they were recorded on may be in them.
        const QString root = QFileInfo(QFINDTESTDATA("fixtures/codex/policy.json")).absolutePath();
        const QString host = QSysInfo::machineHostName();
        int files = 0;
        QDirIterator it(root, {"*.json", "*.jsonl"}, QDir::Files, QDirIterator::Subdirectories);
        while (it.hasNext()) {
            const QString path = it.next();
            QFile file(path);
            QVERIFY(file.open(QIODevice::ReadOnly));
            const QString text = QString::fromUtf8(file.readAll());
            ++files;
            QVERIFY2(!text.contains("/home/") && !text.contains("/Users/") && !text.contains("/tmp/") && !text.contains(".cache"), qPrintable(path));
            QVERIFY2(host.isEmpty() || host.size() < 4 || !text.contains(host, Qt::CaseInsensitive), qPrintable(path));
            static const QRegularExpression email(R"([\w.+-]+@[\w-]+\.[\w.]+)");
            QVERIFY2(!email.match(text).hasMatch() && !text.contains("auth.json"), qPrintable(path));
        }
        QVERIFY(files > 20);
    }
};

QTEST_MAIN(CodexPolicyTests)
#include "codexpolicy_tests.moc"

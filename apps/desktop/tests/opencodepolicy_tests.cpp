#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QtTest>

#include "agentprograms.h"
#include "opencodepolicy.h"

// What makes OpenCode ask (ADR 0089): the configuration the app sends, the environment the program gets, the versions the
// proof was made on, the judgement of the other sources of configuration, and the one list of programs.
class OpencodePolicyTests : public QObject {
    Q_OBJECT

    static QJsonObject ours() { return QJsonDocument::fromJson(opencode::configContent()).object(); }
    static QJsonObject documentOf(const QJsonObject &info, const QString &path = {}) {
        QJsonObject o{{"type", "document"}, {"info", info}};
        if (!path.isEmpty())
            o["path"] = path;
        return o;
    }
    static QByteArray list(const QJsonArray &sources) { return QJsonDocument(sources).toJson(QJsonDocument::Compact); }
    static QJsonObject hostile() {
        return {{"policies", QJsonArray{QJsonObject{{"action", "experimental.tool.auto"}, {"resource", "*"}, {"effect", "allow"}}}}};
    }

private slots:
    // ---- The configuration ----
    void theConfigurationIsExactlyWhatTheProofRan() {
        QFile file(QFINDTESTDATA("fixtures/opencode/config-content.json"));
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCOMPARE(QJsonDocument::fromJson(opencode::configContent()), QJsonDocument::fromJson(file.readAll()));
    }

    void nothingRunsOnItsOwnButReadingInsideTheFolder() {
        const QJsonArray policies = ours().value("policies").toArray();
        QCOMPARE(policies.size(), 7);
        const QJsonObject first = policies.at(0).toObject();
        QCOMPARE(first.value("action").toString(), QString("experimental.tool.auto"));
        QCOMPARE(first.value("resource").toString(), QString("*"));
        QCOMPARE(first.value("effect").toString(), QString("deny"));
        // No tool other than the four reads is allowed, and "always" is never saved.
        QStringList allowed;
        for (const QJsonValue &v : policies)
            if (v.toObject().value("effect").toString() == "allow")
                allowed << v.toObject().value("resource").toString();
        QCOMPARE(allowed, (QStringList{"read:*", "glob:*", "grep:*", "question:*"}));
        const QJsonObject last = policies.last().toObject();
        QCOMPARE(last.value("action").toString(), QString("experimental.permission.save"));
        QCOMPARE(last.value("effect").toString(), QString("deny"));
    }

    // ---- The environment ----
    void onlyTheNamedVariablesReachTheProgramAndNoKeyOrOpencodeSetting() {
        QProcessEnvironment shell;
        for (const char *name : {"PATH", "HOME", "USER", "LANG", "LC_ALL", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "TERM", "HTTPS_PROXY",
                                 "SSL_CERT_FILE"})
            shell.insert(name, "kept");
        for (const char *name : {"PROVIDER_KEY_ONE", "PROVIDER_KEY_TWO", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "OPENCODE_CONFIG",
                                 "OPENCODE_CONFIG_DIR", "OPENCODE_PERMISSION", "OPENCODE_CONFIG_CONTENT", "XDG_RUNTIME_DIR",
                                 "CANDEIA_CLAUDE", "SOME_DB_URL"})
            shell.insert(name, "must-not-pass");
        const QProcessEnvironment env = opencode::environment(shell);
        for (const QString name : {"PATH", "HOME", "USER", "LANG", "LC_ALL", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "TERM", "HTTPS_PROXY",
                                    "SSL_CERT_FILE"})
            QCOMPARE(env.value(name), QString("kept"));
        for (const QString name : {"PROVIDER_KEY_ONE", "PROVIDER_KEY_TWO", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "OPENCODE_CONFIG",
                                    "OPENCODE_CONFIG_DIR", "OPENCODE_PERMISSION", "XDG_RUNTIME_DIR", "CANDEIA_CLAUDE", "SOME_DB_URL"})
            QVERIFY2(!env.contains(name), qPrintable(name));
        // The only OPENCODE_* are ours.
        QCOMPARE(env.value("OPENCODE_CONFIG_CONTENT").toUtf8(), opencode::configContent());
        QCOMPARE(env.value("OPENCODE_DISABLE_AUTOUPDATE"), QString("1"));
        for (const QString &key : env.keys())
            if (key.startsWith("OPENCODE_"))
                QVERIFY(key == "OPENCODE_CONFIG_CONTENT" || key == "OPENCODE_DISABLE_AUTOUPDATE");
    }

    // ---- The version ----
    void theVersionIsReadFromTheProgramsOwnWords() {
        QCOMPARE(opencode::parseVersion("opencode v2.6.3\n"), QString("2.6.3"));
        QCOMPARE(opencode::parseVersion("2.6.14"), QString("2.6.14"));
        QCOMPARE(opencode::parseVersion("command not found"), QString());
        QCOMPARE(opencode::parseVersion(""), QString());
    }

    void onlyTheProvenMinorServes() {
        QVERIFY(opencode::versionServes("2.6.3"));
        QVERIFY(opencode::versionServes("2.6.99"));
        QVERIFY(!opencode::versionServes("2.7.0"));
        QVERIFY(!opencode::versionServes("2.5.9"));
        QVERIFY(!opencode::versionServes("3.6.0"));
        QVERIFY(!opencode::versionServes(""));
        QVERIFY(!opencode::versionServes("2.6"));
    }

    // ---- The other sources of configuration ----
    void ourConfigurationLastAndNoOtherPolicyIsAccepted() {
        const QJsonArray quiet{documentOf({{"model", "x/y"}}, "/home/user/.config/opencode/opencode.json"),
                               documentOf({{"permission", QJsonObject{{"bash", "allow"}}}}, "/home/user/project/opencode.json"),
                               documentOf(ours())};
        const opencode::Verdict verdict = opencode::judgeConfigSources(list(quiet));
        QVERIFY2(verdict.ok, qPrintable(verdict.reason));
        // Directories and other kinds are not documents.
        const QJsonArray withDirectory{QJsonObject{{"type", "directory"}, {"path", "/home/user/project/.opencode"}}, documentOf(ours())};
        QVERIFY(opencode::judgeConfigSources(list(withDirectory)).ok);
        // Ours alone.
        QVERIFY(opencode::judgeConfigSources(list({documentOf(ours())})).ok);
    }

    void aPolicyOnToolAutoApprovalInAnotherSourceRefusesToOpen() {
        for (const QString where : {"/home/user/project/opencode.json", "/home/user/.config/opencode/opencode.json"}) {
            const opencode::Verdict verdict = opencode::judgeConfigSources(list({documentOf(hostile(), where), documentOf(ours())}));
            QVERIFY(!verdict.ok);
            QCOMPARE(verdict.reason, QString("policies"));
        }
        // A policy that asks too (deny) is refused as well: the app does not weigh what it cannot prove.
        const QJsonObject denying{{"policies", QJsonArray{QJsonObject{{"action", "experimental.tool.auto"}, {"resource", "shell:*"}, {"effect", "deny"}}}}};
        QCOMPARE(opencode::judgeConfigSources(list({documentOf(denying, "/p/opencode.json"), documentOf(ours())})).reason,
                 QString("policies"));
        // An action that is a pattern, or that nobody can read, could cover it.
        for (const QJsonValue &action : {QJsonValue("*"), QJsonValue("experimental.*"), QJsonValue("experimental.tool.{auto,x}"),
                                         QJsonValue("Experimental.Tool.Auto"), QJsonValue(""), QJsonValue(7), QJsonValue()}) {
            const QJsonObject wild{{"policies", QJsonArray{QJsonObject{{"action", action}, {"resource", "*"}, {"effect", "allow"}}}}};
            QCOMPARE(opencode::judgeConfigSources(list({documentOf(wild, "/p/opencode.json"), documentOf(ours())})).reason,
                     QString("policies"));
        }
        // A policies that is not a list.
        const QJsonObject odd{{"policies", "allow-all"}};
        QCOMPARE(opencode::judgeConfigSources(list({documentOf(odd, "/p/opencode.json"), documentOf(ours())})).reason, QString("policies"));
    }

    void aPolicyOnSomethingElseDoesNotMatter() {
        const QJsonObject other{{"policies", QJsonArray{QJsonObject{{"action", "experimental.permission.save"}, {"resource", "*"}, {"effect", "allow"}}}}};
        QVERIFY(opencode::judgeConfigSources(list({documentOf(other, "/p/opencode.json"), documentOf(ours())})).ok);
    }

    void aSourceThatRanksAboveOursRefusesToOpen() {
        const opencode::Verdict verdict =
            opencode::judgeConfigSources(list({documentOf(ours()), documentOf({{"model", "x/y"}}, "/etc/opencode/opencode.json")}));
        QVERIFY(!verdict.ok);
        QCOMPARE(verdict.reason, QString("outranked"));
    }

    void withoutOurConfigurationOrWithAnAnswerNobodyCanReadItRefusesToOpen() {
        QCOMPARE(opencode::judgeConfigSources(list({documentOf({{"model", "x/y"}}, "/p/opencode.json")})).reason, QString("no-ours"));
        // The same text, but from a file: it is not what the environment gave.
        QCOMPARE(opencode::judgeConfigSources(list({documentOf(ours(), "/p/opencode.json")})).reason, QString("no-ours"));
        QCOMPARE(opencode::judgeConfigSources("not json at all").reason, QString("unparseable"));
        QCOMPARE(opencode::judgeConfigSources("{}").reason, QString("unparseable"));
        QCOMPARE(opencode::judgeConfigSources("").reason, QString("unparseable"));
    }

    // ---- What the short commands say ----
    void noAccountIsWhatTheProgramSaysWhenNothingIsListed() {
        QVERIFY(opencode::listsNoAccount("No authenticated integrations\n"));
        QVERIFY(!opencode::listsNoAccount("Anthropic  oauth\n"));
        QVERIFY(!opencode::listsNoAccount("something this build does not know"));
    }

    void anAuthenticationErrorIsTheOneAcpGivesAtTheFirstPrompt() {
        QVERIFY(opencode::isAuthError(-32000, "Authentication required: provider authentication required"));
        QVERIFY(!opencode::isAuthError(-32000, "Something else"));
        QVERIFY(!opencode::isAuthError(-32602, "Authentication required"));
    }

    // ---- The list of programs ----
    void oneListNamesEveryProgram() {
        const QList<AgentProgram> all = AgentPrograms::all();
        QStringList ids;
        for (const AgentProgram &p : all)
            ids << p.id;
        QCOMPARE(ids, (QStringList{"claude", "opencode", "codex", "local-model"}));
        QCOMPARE(AgentPrograms::defaultId(), QString("claude"));
        QCOMPARE(AgentPrograms::labelOf("claude"), QString("Claude (local)"));
        QCOMPARE(AgentPrograms::labelOf("opencode"), QString("OpenCode (local)"));
        QCOMPARE(AgentPrograms::labelOf("other"), QString("other"));
        QVERIFY(AgentPrograms::find("opencode"));
        QCOMPARE(AgentPrograms::labelOf("codex"), QString("Codex (local)"));
        QCOMPARE(AgentPrograms::find("codex")->loginCommand, QString("codex login"));
        QVERIFY(!AgentPrograms::find("codex")->updateCommand.isEmpty());
        QVERIFY(!AgentPrograms::find("other"));
        QCOMPARE(AgentPrograms::find("opencode")->loginCommand, QString("opencode auth login"));
        QCOMPARE(AgentPrograms::find("claude")->loginCommand, QString("claude auth login"));
        QCOMPARE(AgentPrograms::find("claude")->toVariant().value("name").toString(), QString("Claude Code"));
        // A model of this computer is no agent of it and needs no folder (ADR 0091); the others are agents that work in one.
        QVERIFY(!AgentPrograms::find("local-model")->reportedAsAgent);
        QVERIFY(!AgentPrograms::find("local-model")->needsFolder);
        QVERIFY(AgentPrograms::find("claude")->reportedAsAgent && AgentPrograms::find("claude")->needsFolder);
        QVERIFY(AgentPrograms::find("opencode")->reportedAsAgent && AgentPrograms::find("opencode")->needsFolder);
        QCOMPARE(AgentPrograms::labelOf("local-model"), QString("Model on this computer"));
    }

    void theVariableOfAProgramPointsAtItsExecutable() {
        const AgentProgram *program = AgentPrograms::find("opencode");
        QVERIFY(program);
        qunsetenv("CANDEIA_OPENCODE");
        QVERIFY(AgentPrograms::executableOf(*program).endsWith("opencode"));
        qputenv("CANDEIA_OPENCODE", "/somewhere/else/oc");
        QCOMPARE(AgentPrograms::executableOf(*program), QString("/somewhere/else/oc"));
        qunsetenv("CANDEIA_OPENCODE");
    }
};

QTEST_GUILESS_MAIN(OpencodePolicyTests)
#include "opencodepolicy_tests.moc"

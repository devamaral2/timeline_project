#include <QJsonArray>
#include <QJsonDocument>
#include <QSignalSpy>
#include <QtTest>

#include "generationrunner.h"
#include "llamafake.h"
#include "llamahost.h"
#include "localmodels.h"
#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kMachine = QStringLiteral("00000000-0000-4000-8000-0000000000aa"); // the id the harness gives this computer
const QString kModel = QStringLiteral("bonsai-2-9b");

struct EnvGuard {
    QStringList names;
    void set(const QString &name, const QString &value) {
        qputenv(name.toUtf8().constData(), value.toUtf8());
        names << name;
    }
    ~EnvGuard() {
        for (const QString &name : std::as_const(names))
            qunsetenv(name.toUtf8().constData());
    }
};

QJsonObject turnOf(const QStringList &chunks, double delay = 0) {
    return {{"chunks", QJsonArray::fromStringList(chunks)}, {"delay", delay}};
}

QJsonObject with(QJsonObject turn, const QString &key, const QJsonValue &value) {
    turn.insert(key, value);
    return turn;
}

QJsonObject scriptOf(const QList<QJsonObject> &turns) {
    QJsonArray list;
    for (const QJsonObject &turn : turns)
        list << turn;
    return {{"turns", list}};
}

// The body the server asks with.
QJsonObject requestOf(const QString &text) {
    return {{"model", kModel},
            {"messages", QJsonArray{QJsonObject{{"role", "user"}, {"content", text}}}},
            {"stream", true},
            {"max_tokens", 64}};
}

// What the server reads out of the stream of llama-server.
QString contentOf(const QString &stream) {
    QString content;
    for (const QString &line : stream.split('\n'))
        if (line.startsWith("data: {"))
            content += QJsonDocument::fromJson(line.mid(6).toUtf8())
                           .object()
                           .value("choices")
                           .toArray()
                           .at(0)
                           .toObject()
                           .value("delta")
                           .toObject()
                           .value("content")
                           .toString();
    return content;
}

// This computer with the real LlamaHost over the fake `llama-server`, signed in to a fake API; what the server asks is
// `api.pushGeneration`. The file of the model is sparse, with its mark; nothing is downloaded.
struct Rig {
    EnvGuard env; // first: it is taken back last
    LlamaHost host;
    Harness h;
    QString log;
    std::unique_ptr<GenerationRunner> runner;

    explicit Rig(const QJsonObject &script = scriptOf({turnOf({"Olá", ", mundo"})})) {
        env.set("XDG_DATA_HOME", h.dir.filePath("data"));
        log = h.dir.filePath("llama.log");
        const QString scriptPath = h.dir.filePath("script.json");
        writeLlamaScript(scriptPath, script);
        QDir().mkpath(h.dir.filePath("bin"));
        env.set("CANDEIA_LLAMA_SERVER", fakeLlamaWith(h.dir.filePath("bin"), {{"FAKE_LLAMA_LOG", log}, {"FAKE_LLAMA_SCRIPT", scriptPath}}));
        placeModel(*LocalModels::find(kModel));
        host.setPollInterval(50);
        h.api.setOrderWait(20);
        QVERIFY(h.signIn());
        runner = std::make_unique<GenerationRunner>(&h.api, &h.session, &host, kMachine);
        runner->setPollGap(10);
        runner->setRetryInterval(30);
        runner->setBeatInterval(100);
        runner->setBatchInterval(20);
    }
    QString push(const QString &text = QStringLiteral("oi"), const QString &model = kModel) { return h.api.pushGeneration(model, requestOf(text)); }
    // The bodies llama-server was asked to complete.
    QList<QJsonObject> completions() const {
        QList<QJsonObject> out;
        for (const QJsonObject &line : llamaLog(log)) {
            const QJsonObject request = line.value("request").toObject();
            if (request.value("path").toString() == "/v1/chat/completions")
                out << request.value("body").toObject();
        }
        return out;
    }
    bool aborted() const {
        for (const QJsonObject &line : llamaLog(log))
            if (line.value("aborted").toBool())
                return true;
        return false;
    }
    bool started() const { return !llamaLog(log).isEmpty(); }
    QList<MachineGenerationOutput> outputs(const QString &id) const { return h.api.generationOutputs(id); }
    // The last piece of a call, when it came: `done` or a failure.
    bool ended(const QString &id) const {
        const QList<MachineGenerationOutput> sent = outputs(id);
        return !sent.isEmpty() && (sent.last().done || !sent.last().failure.isEmpty());
    }
    // The numbers of the pieces of a call, in the order they were sent (a piece sent again included).
    QList<int> sentNumbers(const QString &id) const {
        QList<int> numbers;
        for (const FakeApiClient::Call &call : h.api.calls())
            if (call.method == "sendGenerationOutput" && call.args.value("id").toString() == id)
                numbers << call.args.value("body").toMap().value("seq").toInt();
        return numbers;
    }
};

bool numberedInOrder(const QList<MachineGenerationOutput> &outputs) {
    for (int i = 0; i < outputs.size(); ++i)
        if (outputs.at(i).seq != i)
            return false;
    return true;
}

} // namespace

// The model calls the server asks of this computer (ADR 0107): claimed at once, made one at a time by the app's own `llama-server`, and
// sent back as ordered pieces until the end, a failure, or the server saying nobody waits any more.
class GenerationRunnerTests : public QObject {
    Q_OBJECT

private slots:
    void aCallIsClaimedMadeAndSentBackInOrderedPieces() {
        Rig r(scriptOf({turnOf({"Olá", ", mundo", " de novo"}, 0.08)}));
        QSignalSpy finished(r.runner.get(), &GenerationRunner::finished);
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        const QList<MachineGenerationOutput> sent = r.outputs(id);
        QVERIFY(numberedInOrder(sent));
        QVERIFY(sent.first().text.isEmpty()); // the sign of life right after the claim
        QVERIFY(sent.last().done);
        QVERIFY(sent.last().failure.isEmpty());
        QCOMPARE(sent.last().status, 200);
        for (int i = 0; i + 1 < sent.size(); ++i)
            QVERIFY(!sent.at(i).done);
        const QString stream = r.h.api.generationText(id);
        QCOMPARE(contentOf(stream), QString("Olá, mundo de novo"));
        QVERIFY(stream.trimmed().endsWith("data: [DONE]")); // as llama-server wrote it
        QTRY_COMPARE(finished.count(), 1);
        QCOMPARE(r.runner->active(), 0);
        QCOMPARE(r.h.api.callCount("claimGeneration"), 1);
        QCOMPARE(r.completions().size(), 1);
    }

    void onlyTheAllowedFieldsReachLlamaServer() {
        QJsonObject asked = requestOf("oi");
        const QJsonObject clean = asked;
        for (const char *field : {"n_predict", "cache_prompt", "grammar", "chat_template", "slot_id", "user", "url"})
            asked.insert(field, "x");
        QCOMPARE(GenerationRunner::allowed(asked), clean);
        for (const char *field : {"stream_options", "temperature", "top_p", "tools", "tool_choice", "parallel_tool_calls", "response_format",
                                  "chat_template_kwargs", "stop", "seed"})
            QVERIFY2(GenerationRunner::allowed({{field, 1}}).contains(field), field);

        Rig r;
        const QString id = r.h.api.pushGeneration(kModel, asked);
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        QCOMPARE(r.completions().value(0), clean);
    }

    void whileTheModelLoadsAndReadsThePromptEmptyPiecesSayItIsAlive() {
        QJsonObject script = scriptOf({with(turnOf({"Ok."}), "prompt_seconds", 0.8)});
        script.insert("load_seconds", 0.8);
        Rig r(script);
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        const QList<MachineGenerationOutput> sent = r.outputs(id);
        int silent = 0;
        while (silent < sent.size() && sent.at(silent).text.isEmpty())
            ++silent;
        QVERIFY2(silent >= 6, qPrintable(QString::number(silent))); // 1.6 s of silence, one every 100 ms
        for (int i = 0; i < silent; ++i)
            QVERIFY(sent.at(i).status == 0 && !sent.at(i).done);
        QCOMPARE(contentOf(r.h.api.generationText(id)), QString("Ok."));
    }

    // The person stops while the model still reads: the heartbeat is what hears it.
    void notWantedWhileThePromptIsReadClosesTheRequestAndFreesTheSlot() {
        Rig r(scriptOf({with(turnOf({"nunca"}), "prompt_seconds", 60), turnOf({"depois"})}));
        const QString id = r.push();
        QTRY_COMPARE_WITH_TIMEOUT(r.completions().size(), 1, 20000);
        r.h.api.cancelGeneration(id);
        QTRY_VERIFY_WITH_TIMEOUT(r.aborted(), 5000);
        QCOMPARE(r.runner->active(), 0);
        const int sent = int(r.sentNumbers(id).size());
        QTest::qWait(300);
        QCOMPARE(int(r.sentNumbers(id).size()), sent); // nothing more is sent

        const QString next = r.push("e agora?");
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(next), 20000);
        QCOMPARE(contentOf(r.h.api.generationText(next)), QString("depois"));
    }

    void notWantedMidAnswerClosesTheRequest() {
        Rig r(scriptOf({with(turnOf({"começo"}), "hang", true)}));
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(contentOf(r.h.api.generationText(id)) == "começo", 20000);
        r.h.api.cancelGeneration(id);
        QTRY_VERIFY_WITH_TIMEOUT(r.aborted(), 5000);
        QCOMPARE(r.runner->active(), 0);
        QVERIFY(!r.ended(id));
    }

    void aModelThatIsNotOnThisComputerFailsAndStartsNothing() {
        Rig r;
        for (const QString &model : {QStringLiteral("gpt-oss-20b"), QStringLiteral("../../etc/passwd")}) {
            const QString id = r.push("oi", model);
            QTRY_VERIFY(r.ended(id));
            QCOMPARE(r.outputs(id).last().failure, QString("missing"));
            QVERIFY(!r.outputs(id).last().done);
        }
        QVERIFY(!r.started());
    }

    void anErrorOfLlamaServerGoesBackWithItsStatusAndBody() {
        const QJsonObject body{{"error", QJsonObject{{"code", 400}, {"type", "exceed_context_size_error"}, {"message", "too long"}}}};
        Rig r(scriptOf({QJsonObject{{"error", QJsonObject{{"status", 400}, {"body", body}}}}}));
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        QVERIFY(r.outputs(id).last().done);
        QVERIFY(r.outputs(id).last().failure.isEmpty());
        QCOMPARE(r.outputs(id).last().status, 400);
        QCOMPARE(QJsonDocument::fromJson(r.h.api.generationText(id).toUtf8()).object(), body);
    }

    void aProgramThatCannotStartSaysWhy() {
        Rig r({{"load_error", QJsonObject{{"stderr", "llama_init_from_model: failed to initialize the context: std::bad_alloc\n"}, {"code", 1}}}});
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        QCOMPARE(r.outputs(id).last().failure, QString("memory"));
        QVERIFY(!r.outputs(id).last().done);
    }

    void aProgramThatDiesMidAnswerIsAFailureAndNotAnEnd() {
        Rig r(scriptOf({with(turnOf({"um", "dois"}, 0.05), "die_after", 1)}));
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        QCOMPARE(r.outputs(id).last().failure, QString("process"));
        QVERIFY(!r.outputs(id).last().done);
        QCOMPARE(contentOf(r.h.api.generationText(id)), QString("um"));
    }

    void twoCallsRunOneAtATimeInTheOrderTheyCameAndTheOneThatWaitsSaysItIsAlive() {
        Rig r(scriptOf({turnOf({"a", "b", "c", "d"}, 0.3), turnOf({"segunda"})}));
        const QString first = r.push("primeira pergunta");
        QTRY_COMPARE_WITH_TIMEOUT(r.completions().size(), 1, 20000);
        const QString second = r.push("segunda pergunta"); // the poll goes on while one runs
        QTRY_COMPARE(r.h.api.callCount("claimGeneration"), 2);
        QTRY_VERIFY(r.outputs(second).size() >= 3);
        for (const MachineGenerationOutput &output : r.outputs(second))
            QVERIFY(output.text.isEmpty() && !output.done);
        QCOMPARE(r.completions().size(), 1);
        QCOMPARE(r.runner->active(), 2);
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(second), 20000);
        QVERIFY(r.ended(first));
        QCOMPARE(contentOf(r.h.api.generationText(first)), QString("abcd"));
        QCOMPARE(contentOf(r.h.api.generationText(second)), QString("segunda"));
        QCOMPARE(r.completions().value(1).value("messages").toArray().at(0).toObject().value("content").toString(), QString("segunda pergunta"));
        QCOMPARE(r.runner->active(), 0);
    }

    void aPieceThatDidNotArriveIsSentAgainWithTheSameNumber() {
        Rig r;
        r.h.api.failNext("sendGenerationOutput", {ApiError::Network, 0, 0, {}}, 2);
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        QCOMPARE(r.sentNumbers(id).mid(0, 3), QList<int>({0, 0, 0}));
        QVERIFY(numberedInOrder(r.outputs(id)));
        QCOMPARE(contentOf(r.h.api.generationText(id)), QString("Olá, mundo"));
        QCOMPARE(r.completions().size(), 1);
    }

    void aCallSomeoneElseTookIsLeftAlone() {
        Rig r;
        r.h.api.failNext("claimGeneration", {ApiError::NotFound, 404, 0, {}});
        const QString id = r.push();
        QTRY_COMPARE(r.h.api.callCount("claimGeneration"), 1);
        QTest::qWait(700); // it still comes in the poll
        QCOMPARE(r.h.api.callCount("claimGeneration"), 1);
        QCOMPARE(r.h.api.callCount("sendGenerationOutput"), 0);
        QCOMPARE(r.runner->active(), 0);
        QVERIFY(!r.started());
        QVERIFY(r.outputs(id).isEmpty());
    }

    void aClaimThatWasNotHeardIsAskedAgain() {
        Rig r;
        r.h.api.failNext("claimGeneration", {ApiError::Network, 0, 0, {}});
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        QCOMPARE(r.h.api.callCount("claimGeneration"), 2);
        QCOMPARE(r.completions().size(), 1);
    }

    void aLongAnswerGoesInPiecesThatDoNotCutACharacter() {
        const QString long_ = QString::fromUtf8("a") + QString::fromUtf8("🔥").repeated(5000); // 10 001 UTF-16 units
        Rig r(scriptOf({with(turnOf({long_}), "utf8", true)}));
        const QString id = r.push();
        QTRY_VERIFY_WITH_TIMEOUT(r.ended(id), 20000);
        int withText = 0;
        for (const MachineGenerationOutput &output : r.outputs(id)) {
            QVERIFY(output.text.size() <= GenerationRunner::kMaxPiece);
            if (output.text.isEmpty())
                continue;
            ++withText;
            QVERIFY(!output.text.back().isHighSurrogate() && !output.text.front().isLowSurrogate());
        }
        QVERIFY(withText >= 3);
        QCOMPARE(contentOf(r.h.api.generationText(id)), long_);

        const QString pair = QString::fromUtf8("ab🔥");
        QCOMPARE(GenerationRunner::pieceLength(pair, 4), 4);
        QCOMPARE(GenerationRunner::pieceLength(pair, 3), 2);
        QCOMPARE(GenerationRunner::pieceLength("ab", 3), 2);
    }

    void signingOutStopsEverythingAndTellsNothingMore() {
        Rig r(scriptOf({with(turnOf({"começo"}), "hang", true)}));
        const QString id = r.push();
        const QString waiting = r.push("outra");
        QTRY_VERIFY_WITH_TIMEOUT(contentOf(r.h.api.generationText(id)) == "começo", 20000);
        QTRY_COMPARE(r.runner->active(), 2);
        r.h.session.logout();
        QTRY_VERIFY_WITH_TIMEOUT(r.aborted(), 5000);
        QCOMPARE(r.runner->active(), 0);
        const int sent = r.h.api.callCount("sendGenerationOutput");
        const int polls = r.h.api.callCount("pollMachineOrders");
        QTest::qWait(300);
        QCOMPARE(r.h.api.callCount("sendGenerationOutput"), sent);
        QCOMPARE(r.h.api.callCount("pollMachineOrders"), polls);
        QCOMPARE(r.completions().size(), 1);
        Q_UNUSED(waiting)
    }
};

QTEST_MAIN(GenerationRunnerTests)
#include "generationrunner_tests.moc"

#include <QTest>

#include <QJsonArray>
#include <QJsonDocument>
#include <QTemporaryDir>

#include "modelrules.h"
#include "translator.h"

using namespace ModelRules;

// What the web's own code answers (apps/mobile/app/src/test/resources/fixtures, written by `pnpm --filter @repo/mobile run
// generate:fixtures`), in Portuguese: the picker of the desktop says and does the same. A fixture that is not there is a failure.
class ModelRulesTests : public QObject {
    Q_OBJECT

    QTemporaryDir m_dir;
    std::unique_ptr<Translator> m_translator;
    QJsonObject m_cases;
    ModelOptions m_options;

    static QJsonDocument fixture(const QString &name) {
        QFile file(QStringLiteral(CANDEIA_WEB_FIXTURES "/%1.json").arg(name));
        return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()) : QJsonDocument();
    }
    static QMap<QString, bool> flags(const QJsonValue &value) {
        QMap<QString, bool> map;
        const QJsonObject object = value.toObject();
        for (auto it = object.begin(); it != object.end(); ++it)
            map.insert(it.key(), it.value().toBool());
        return map;
    }
    static Memory memoryOf(const QJsonValue &value) {
        const QJsonObject object = value.toObject();
        return {object.value("effort").toString(), object.value("provider").toString(), flags(object.value("thinkOff")),
                flags(object.value("ultracode")), flags(object.value("fast"))};
    }
    static QJsonObject json(const QMap<QString, bool> &map) {
        QJsonObject object;
        for (auto it = map.begin(); it != map.end(); ++it)
            object.insert(it.key(), it.value());
        return object;
    }
    static QJsonObject json(const Memory &memory) {
        QJsonObject object{{"thinkOff", json(memory.thinkOff)}, {"ultracode", json(memory.ultracode)}, {"fast", json(memory.fast)}};
        if (!memory.effort.isEmpty())
            object.insert("effort", memory.effort);
        if (!memory.provider.isEmpty())
            object.insert("provider", memory.provider);
        return object;
    }
    static QJsonValue json(const ModelChoice &choice) { return choice.isValid() ? QJsonValue(choice.toJson()) : QJsonValue(QJsonValue::Null); }
    static QJsonObject json(const Picked &picked) { return {{"asked", json(picked.asked)}, {"memory", json(picked.memory)}}; }
    static QStringList strings(const QJsonValue &value) {
        QStringList list;
        for (const QJsonValue &item : value.toArray())
            list << item.toString();
        return list;
    }
    static ModelChoice choice(const QJsonValue &value) { return ModelChoice::fromJson(value.toObject()); }
    static QByteArray text(const QJsonValue &value) {
        return QJsonDocument(QJsonArray{value}).toJson(QJsonDocument::Compact);
    }

    // Runs `answer` over every case of a section and compares its answer with the web's `result`.
    void check(const QString &section, const std::function<QJsonValue(const QJsonObject &)> &answer) {
        const QJsonArray cases = m_cases.value(section).toArray();
        QVERIFY2(!cases.isEmpty(), qPrintable("no cases of " + section));
        for (const QJsonValue &item : cases) {
            const QJsonObject given = item.toObject();
            const QJsonValue mine = answer(given);
            if (mine != given.value("result"))
                QFAIL(qPrintable(QString("%1: %2\n  mine: %3").arg(section, QString(text(given)), QString(text(mine)))));
        }
    }
    static QJsonValue orNull(const QString &value) { return value.isEmpty() ? QJsonValue(QJsonValue::Null) : QJsonValue(value); }
    static QJsonValue json(const ComputerGroup &group) {
        if (group.rows.isEmpty())
            return QJsonValue(QJsonValue::Null);
        // The one text that is not the web's: the app has a screen of its own where the models are downloaded.
        const QString explanation = QString(group.explanation).replace("em Modelos neste computador, no pé da barra da esquerda", "em Provedores, em Modelos no computador");
        QJsonArray rows;
        for (const ComputerRow &row : group.rows)
            rows << QJsonObject{{"key", row.key},           {"machineId", row.machineId},   {"modelId", row.modelId},
                                {"name", row.name},         {"companyId", row.companyId},   {"selectable", row.selectable},
                                {"favoriteId", orNull(row.favoriteId)}, {"reason", orNull(row.reason)}, {"detail", row.detail}};
        return QJsonObject{{"title", group.title}, {"explanation", explanation}, {"rows", rows}};
    }
    Followed followed(const QJsonValue &sent) const { return {choice(sent), m_options.companies}; }

private slots:
    void initTestCase() {
        QFile language(m_dir.filePath("language"));
        QVERIFY(language.open(QIODevice::WriteOnly));
        language.write("pt\n");
        language.close();
        m_translator = std::make_unique<Translator>(m_dir.filePath("language"));
        QCoreApplication::installTranslator(m_translator.get());
        m_cases = fixture("model-picker").object();
        m_options = ModelOptions::fromJson(fixture("model-picker-options").object());
        QVERIFY(!m_cases.isEmpty());
        QCOMPARE(m_options.companies.size(), 5);
    }

    // The words of the sheet, by the key they have on the web: the source here is English.
    void theWordsOfTheSheetAreTheWebs() {
        const QJsonObject web = m_cases.value("texts").toObject();
        const QMap<QString, const char *> plain = {
            {"dialog", "Choice of the model"},
            {"conversation", "Conversation"},
            {"conversationWhen", "Answers in the chat"},
            {"router", "Router"},
            {"routerWhen", "Chooses who does each request"},
            {"agentsFailed", "Could not load the agents."},
            {"retry", "Try again"},
            {"saveFailed", "Could not save the model. Try again."},
            {"followConversation", "Same as the conversation"},
            {"appModel", "The app's model"},
            {"noFavorites", "No favorite yet. Touch the star of a model for it to show here."},
            {"search", "Search a model"},
            {"clearSearch", "Clear the search"},
            {"noResults", "No model with that name."},
            {"effort", "Effort"},
            {"think", "Think before answering"},
            {"thinkHint", "Slower"},
        };
        for (auto it = plain.begin(); it != plain.end(); ++it)
            QCOMPARE(QCoreApplication::translate("ModelSheet", it.value()), web.value(it.key()).toString());
        const auto sample = [&web](const char *key) { return web.value(key).toArray().last().toObject(); };
        const QMap<QString, const char *> named = {{"switchAgent", "Change the agent, now: %1"},
                                                   {"favorite", "Add to the favorites: %1"},
                                                   {"unfavorite", "Take out of the favorites: %1"},
                                                   {"pinned", "Always in the favorites: %1"}};
        for (auto it = named.begin(); it != named.end(); ++it) {
            const QJsonObject item = sample(qPrintable(it.key()));
            QCOMPARE(QCoreApplication::translate("ModelSheet", it.value()).arg(item.value("args").toArray().first().toString()),
                     item.value("result").toString());
        }
        for (const char *key : {"searchPlaceholder", "modelCount"})
            for (const QJsonValue &item : web.value(key).toArray())
                QCOMPARE(QCoreApplication::translate("ModelSheet", QString(key) == "modelCount" ? "%n models" : "Search in %n models", nullptr,
                                                     item.toObject().value("args").toArray().first().toInt()),
                         item.toObject().value("result").toString());
    }

    void theTitleAndTheKindOfEachTarget() {
        check("title", [](const QJsonObject &given) {
            const QJsonObject target = given.value("target").toObject();
            return QJsonValue(pickerTitle({{}, target.value("kind").toString(), target.value("name").toString(),
                                           target.value("icon").toString(), target.value("origin").toString()}));
        });
        check("agentKind", [](const QJsonObject &given) { return QJsonValue(agentKind(given.value("kind").toString())); });
    }

    void whatEachTargetMayChoose() {
        check("allowed", [this](const QJsonObject &given) {
            QJsonArray companies;
            for (const ModelCompany &company :
                 allowedCompanies(m_options.companies, given.value("kind").toString(), strings(given.value("providers")))) {
                QJsonArray models;
                for (const CompanyModel &model : company.models) {
                    QJsonArray providers;
                    for (const ModelConnection &connection : model.connections)
                        providers << connection.provider;
                    models << QJsonObject{{"id", model.id}, {"providers", providers}};
                }
                companies << QJsonObject{{"id", company.id}, {"models", models}};
            }
            return QJsonValue(companies);
        });
        check("findChoice", [this](const QJsonObject &given) {
            const Found found = findChoice(m_options.companies, choice(given.value("asked")));
            return found ? QJsonValue(QJsonObject{{"company", found.company->id}, {"model", found.model->id}, {"connection", found.connection->name}})
                         : QJsonValue(QJsonValue::Null);
        });
    }

    void whatGoesWithTheRequest() {
        check("sent", [this](const QJsonObject &given) {
            return json(sentSelection(choice(given.value("asked")), m_options.companies, memoryOf(given.value("memory"))));
        });
        check("storedView", [this](const QJsonObject &given) {
            return QJsonValue(json(storedView(choice(given.value("stored")), m_options.companies, memoryOf(given.value("memory")))));
        });
    }

    void whatEachTouchChanges() {
        check("chooseEntry", [this](const QJsonObject &given) {
            const auto picked = chooseEntry(choice(given.value("asked")), *findModel(m_options.companies, given.value("model").toString()),
                                            m_options.companies, memoryOf(given.value("memory")));
            return picked ? QJsonValue(json(*picked)) : QJsonValue(QJsonValue::Null);
        });
        check("chooseConnection", [this](const QJsonObject &given) {
            const ModelChoice asked = choice(given.value("asked"));
            for (const ModelConnection &connection : findChoice(m_options.companies, asked).model->connections)
                if (connection.provider == given.value("provider").toString())
                    return QJsonValue(json(chooseConnection(asked, connection, m_options.companies, memoryOf(given.value("memory")))));
            return QJsonValue();
        });
        check("chooseLevel", [](const QJsonObject &given) {
            return QJsonValue(json(chooseLevel(choice(given.value("asked")), given.value("effort").toString(), memoryOf(given.value("memory")))));
        });
        check("chooseThinking", [](const QJsonObject &given) {
            return QJsonValue(json(chooseThinking(choice(given.value("asked")), given.value("model").toString(), given.value("on").toBool(),
                                                  memoryOf(given.value("memory")))));
        });
        check("chooseSwitch", [](const QJsonObject &given) {
            return QJsonValue(json(chooseSwitch(choice(given.value("asked")), given.value("id").toString(), given.value("on").toBool(),
                                                memoryOf(given.value("memory")))));
        });
    }

    void theEffortAndTheSwitches() {
        const QJsonObject labels = m_cases.value("effortLabels").toObject();
        QCOMPARE(labels.size(), 7);
        for (auto it = labels.begin(); it != labels.end(); ++it)
            QCOMPARE(effortLabel(it.key()), it.value().toString());
        check("levelText", [this](const QJsonObject &given) { return QJsonValue(levelText(choice(given.value("sent")), m_options.companies)); });
        check("effortControl", [this](const QJsonObject &given) {
            const EffortControl control = effortControl(given.value("kind").toString(), choice(given.value("asked")), m_options.companies,
                                                        memoryOf(given.value("memory")), followed(given.value("conversation")));
            QJsonObject object{{"kind", control.kind}};
            if (control.kind == "text")
                object.insert("text", control.text);
            if (control.kind == "think")
                object.insert("on", control.on);
            if (control.kind == "steps") {
                object.insert("levels", QJsonArray::fromStringList(control.levels));
                object.insert("chosen", control.chosen);
            }
            return QJsonValue(object);
        });
        check("switches", [this](const QJsonObject &given) {
            QJsonArray list;
            for (const Switch &item : pickerSwitches(given.value("kind").toString(), choice(given.value("asked")), m_options.companies))
                list << QJsonObject{{"id", item.id}, {"label", item.label}, {"hint", item.hint}, {"on", item.on}};
            return QJsonValue(list);
        });
        check("subtitle", [this](const QJsonObject &given) {
            const Subtitle subtitle = pickerSubtitle(given.value("kind").toString(), choice(given.value("asked")), m_options.companies,
                                                     followed(given.value("conversation")));
            QJsonObject object{{"name", subtitle.name}};
            if (!subtitle.company.isEmpty())
                object.insert("company", subtitle.company);
            if (!subtitle.note.isEmpty())
                object.insert("note", subtitle.note);
            return QJsonValue(object);
        });
    }

    void theTabsAndTheSearch() {
        check("blocks", [this](const QJsonObject &given) {
            QJsonArray list;
            for (const Block &block : modelBlocks(m_options.companies, strings(given.value("favorites")))) {
                QJsonArray rows;
                for (const Entry &entry : block.rows) {
                    QJsonArray connections;
                    for (const ModelConnection &connection : entry.model.connections)
                        connections << connection.provider;
                    rows << QJsonObject{{"id", entry.model.id}, {"connections", connections}};
                }
                list << QJsonObject{{"id", block.id}, {"name", block.name}, {"count", int(block.rows.size())}, {"rows", rows}};
            }
            return QJsonValue(list);
        });
        check("openingBlock", [this](const QJsonObject &given) {
            const QJsonValue computer = given.value("computerFavorite");
            return QJsonValue(openingBlock(modelBlocks(m_options.companies, strings(given.value("favorites"))), choice(given.value("asked")),
                                           computer.isBool() ? std::optional<bool>(computer.toBool()) : std::nullopt));
        });
        check("search", [this](const QJsonObject &given) {
            QJsonArray ids;
            const QStringList favorites = strings(given.value("favorites"));
            for (const Block &block : modelBlocks(m_options.companies, favorites))
                if (block.id == given.value("tab").toString())
                    for (const Entry &entry : searchModels(block.rows, favorites, given.value("query").toString()))
                        ids << entry.model.id;
            return QJsonValue(ids);
        });
        const QJsonObject limit = m_cases.value("searchLimit").toObject();
        QCOMPARE(int(searchModels(modelBlocks(ModelOptions::fromJson(limit).companies, {}).value(1).rows, {}, limit.value("query").toString()).size()),
                 int(limit.value("result").toArray().size()));
        check("toggleFavorite", [](const QJsonObject &given) {
            return QJsonValue(QJsonArray::fromStringList(toggleFavorite(strings(given.value("favorites")), given.value("id").toString())));
        });
    }

    void theModelsOfTheComputers() {
        const QJsonObject local = fixture("model-picker-local").object();
        const QJsonArray cases = local.value("cases").toArray();
        QVERIFY(!cases.isEmpty());
        for (const QJsonValue &item : cases) {
            const MachineList machines = MachineList::fromJson(item.toObject());
            QCOMPARE(text(json(computerGroup(machines, false))), text(item.toObject().value("group")));
            QCOMPARE(text(json(computerGroup(machines, true))), text(item.toObject().value("choosable")));
        }
        const QJsonObject catalog = local.value("catalog").toObject();
        QCOMPARE(text(json(computerGroup(MachineList::fromJson({{"catalog", catalog.value("models")}}), true))), text(catalog.value("group")));
        const QList<ComputerRow> offered = computerGroup(MachineList::fromJson({{"catalog", catalog.value("models")}}), true).rows;
        const QJsonArray searches = local.value("search").toArray();
        QVERIFY(!searches.isEmpty());
        for (const QJsonValue &item : searches) {
            QStringList keys;
            for (const ComputerRow &row : searchComputerRows(offered, item.toObject().value("query").toString()))
                keys << row.key;
            QCOMPARE(keys, strings(item.toObject().value("result")));
        }
        for (const QJsonValue &item : local.value("favorites").toArray()) {
            QStringList keys;
            for (const ComputerRow &row :
                 favoriteComputerRows(computerGroup(MachineList::fromJson(item.toObject()), true), strings(item.toObject().value("favorites"))))
                keys << row.key;
            QCOMPARE(keys, strings(item.toObject().value("result")));
        }
    }

    void theFreeUseIsSaid() {
        const QJsonObject texts = fixture("free-usage-texts").object();
        QVERIFY(!texts.isEmpty());
        for (const QJsonValue &item : texts.value("chatOff").toArray())
            QCOMPARE(chatOffText(FreeUsage::fromJson(item.toObject().value("free").toObject())), item.toObject().value("result").toString());
        for (const QJsonValue &item : texts.value("rowRemaining").toArray()) {
            const int left = item.toObject().value("args").toArray().first().toInt();
            QCOMPARE(freeRowNote({"limited", "m", 10, left}, {"free", "Grátis", "m"}), item.toObject().value("result").toString());
        }
        QCOMPARE(freeRowNote({"unlimited", "m"}, {"free", "Grátis", "m"}), texts.value("plain").toObject().value("rowUnlimited").toString());
        QCOMPARE(freeRowNote({"limited", "m", 10, 3}, {"openrouter", "OpenRouter", "m"}), QString());
    }

    void aProviderComesBackToItsOwnModel() {
        QCOMPARE(providerModel(m_options.companies, "anthropic", "claude-haiku-5-5"), QString("claude-haiku-5-5"));
        QCOMPARE(providerModel(m_options.companies, "anthropic", "gone"), QString("claude-opus-5-6")); // no default marked: the first
        QCOMPARE(providerModel(m_options.companies, "nobody", {}), QString());
        QCOMPARE(resolveSelection(m_options, {"nobody", "x", "high"}), m_options.defaults);
        QCOMPARE(resolveSelection(m_options, {"openai", "gone", "high"}), (ModelChoice{"openai", "gpt-6.2-sol", "high"}));
        // A saved default that cannot be used now is not changed for another provider in silence.
        const ModelOptions unavailable = ModelOptions::fromJson(fixture("chat-model-options-unavailable-default").object());
        QCOMPARE(unavailable.defaults,
                 ModelChoice::fromJson(fixture("chat-model-options-unavailable-default").object().value("unavailableDefault").toObject()));
        QVERIFY(unavailable.defaults.isValid());
    }
};

QTEST_GUILESS_MAIN(ModelRulesTests)
#include "modelrules_tests.moc"

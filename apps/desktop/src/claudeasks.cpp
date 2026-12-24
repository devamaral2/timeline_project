#include "claudeasks.h"

#include "claudeconversation.h"

namespace {

QString str(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

// What the model reads when the user said no (not translated: it is for the model).
QString denialMessage(const QString &kind) {
    if (kind == "plan")
        return QStringLiteral("The user wants to keep planning. Revise the plan with them and call ExitPlanMode again when it is ready.");
    if (kind == "question")
        return QStringLiteral("The user dismissed the question without answering it.");
    return QStringLiteral("The user denied this tool call from Candeia.");
}

} // namespace

bool ClaudeAsks::ask(const QString &requestId, const QJsonObject &request, const QString &turnId, const QString &cwd) {
    if (str(request.value("subtype")) != "can_use_tool" || requestId.isEmpty())
        return false;
    Card card;
    card.id = requestId;
    card.turnId = turnId;
    card.tool = str(request.value("tool_name"));
    if (card.tool.isEmpty())
        return false;
    card.toolUseId = str(request.value("tool_use_id"));
    card.input = request.value("input").toObject();
    card.description = str(request.value("description"));
    card.reason = str(request.value("decision_reason"));
    card.suggestions = request.value("permission_suggestions").toArray();
    const bool interactive = request.value("requires_user_interaction").toBool();
    card.canAlways = !interactive && !request.value("suppress_always_allow_rule").toBool();

    if (card.tool == "AskUserQuestion") {
        card.kind = "question";
        card.canAlways = false;
        for (const QJsonValue &value : card.input.value("questions").toArray()) {
            const QJsonObject item = value.toObject();
            Question question;
            question.question = str(item.value("question"));
            question.header = str(item.value("header"));
            question.multiSelect = item.value("multiSelect").toBool();
            for (const QJsonValue &option : item.value("options").toArray())
                question.options << QPair<QString, QString>{str(option.toObject().value("label")), str(option.toObject().value("description"))};
            if (!question.question.isEmpty() && !question.options.isEmpty())
                card.questions << question;
        }
        // Nothing to pick from: the card could never be answered but with a no.
    } else if (card.tool == "ExitPlanMode") {
        card.kind = "plan";
        card.canAlways = false;
        card.plan = str(card.input.value("plan"));
        card.planFile = str(card.input.value("planFilePath"));
    } else {
        card.kind = "permission";
        card.entry = claudeToolPreview(card.tool, card.input, cwd);
        card.entry.id = QStringLiteral("card-") + requestId; // not the tool use id: its head must not open the trace entry above
    }
    m_cards << card;
    emit changed();
    emit asked(variant(m_cards.last()));
    return true;
}

bool ClaudeAsks::askPermission(const QString &requestId, const QString &tool, const TraceEntry &entry, const QString &description,
                               const QString &turnId) {
    if (requestId.isEmpty() || tool.isEmpty() || find(requestId))
        return false;
    Card card;
    card.id = requestId;
    card.turnId = turnId;
    card.kind = "permission";
    card.tool = tool;
    card.toolUseId = entry.id;
    card.description = description;
    card.canAlways = false;
    card.entry = entry;
    card.entry.id = QStringLiteral("card-") + requestId;
    m_cards << card;
    emit changed();
    emit asked(variant(m_cards.last()));
    return true;
}

ClaudeAsks::Card *ClaudeAsks::find(const QString &requestId) {
    for (Card &card : m_cards)
        if (card.id == requestId)
            return &card;
    return nullptr;
}

void ClaudeAsks::withdraw(const QString &requestId) {
    Card *card = find(requestId);
    if (!card || card->state != "pending")
        return;
    card->state = "cancelled";
    emit changed();
}

void ClaudeAsks::cancelAll() {
    bool any = false;
    for (Card &card : m_cards)
        if (card.state == "pending") {
            card.state = "cancelled";
            any = true;
        }
    if (any)
        emit changed();
}

void ClaudeAsks::finish(Card &card, const QString &state, const QJsonObject &body) {
    card.state = state;
    emit changed();
    emit reply(card.id, body);
}

// What "allow always" sends: the rules the CLI suggested (never for a file of the repository),
// or, when it suggested none, a rule for every use of the tool; both for this session only.
QJsonArray ClaudeAsks::alwaysRules(const Card &card) {
    QJsonArray permissions;
    for (const QJsonValue &value : card.suggestions) {
        QJsonObject suggestion = value.toObject();
        if (str(suggestion.value("type")) != "addRules" || str(suggestion.value("behavior")) != "allow")
            continue;
        suggestion.insert("destination", "session"); // never a file of the user's repository
        permissions << suggestion;
    }
    if (permissions.isEmpty())
        permissions << QJsonObject{{"type", "addRules"},
                                   {"rules", QJsonArray{QJsonObject{{"toolName", card.tool}}}},
                                   {"behavior", "allow"},
                                   {"destination", "session"}};
    return permissions;
}

void ClaudeAsks::answer(const QString &requestId, const QString &choice) {
    Card *card = find(requestId);
    if (!card || card->state != "pending")
        return;
    if (choice == "deny") {
        finish(*card, "denied", {{"behavior", "deny"}, {"message", denialMessage(card->kind)}, {"interrupt", false}});
        return;
    }
    if (card->kind == "question")
        return; // answered by choosing the options
    QJsonObject body{{"behavior", "allow"}, {"updatedInput", card->input}};
    if (choice == "always" && card->canAlways) {
        const QJsonArray permissions = alwaysRules(*card);
        body.insert("updatedPermissions", permissions);
        body.insert("decisionClassification", "user_permanent");
        finish(*card, "allowedAlways", body);
        return;
    }
    finish(*card, "allowed", body);
}

void ClaudeAsks::chooseOption(const QString &requestId, int question, const QString &label) {
    Card *card = find(requestId);
    if (!card || card->state != "pending" || card->kind != "question" || question < 0 || question >= card->questions.size())
        return;
    Question &q = card->questions[question];
    const bool known = std::any_of(q.options.cbegin(), q.options.cend(), [&](const auto &option) { return option.first == label; });
    if (!known)
        return;
    if (q.multiSelect) {
        if (!q.selected.removeOne(label))
            q.selected << label;
    } else {
        q.selected = {label};
        q.other.clear(); // one answer: the pick replaces the words
    }
    if (card->questions.size() == 1 && !q.multiSelect) {
        answerQuestions(*card);
        return;
    }
    emit changed();
}

void ClaudeAsks::setOther(const QString &requestId, int question, const QString &text) {
    Card *card = find(requestId);
    if (!card || card->state != "pending" || card->kind != "question" || question < 0 || question >= card->questions.size())
        return;
    Question &q = card->questions[question];
    const QString words = text.trimmed();
    if (words == q.other)
        return;
    q.other = words;
    if (!q.multiSelect && !words.isEmpty())
        q.selected.clear(); // one answer: the words replace the pick
    if (card->questions.size() == 1 && !q.multiSelect && !words.isEmpty()) {
        answerQuestions(*card);
        return;
    }
    emit changed();
}

bool ClaudeAsks::submittable(const Card &card) const {
    if (card.questions.isEmpty())
        return false;
    return std::all_of(card.questions.cbegin(), card.questions.cend(), [](const Question &q) { return !q.parts().isEmpty(); });
}

void ClaudeAsks::submitQuestion(const QString &requestId) {
    Card *card = find(requestId);
    if (!card || card->state != "pending" || card->kind != "question" || !submittable(*card))
        return;
    answerQuestions(*card);
}

void ClaudeAsks::answerQuestions(Card &card) {
    QJsonObject answers;
    for (const Question &q : card.questions) {
        answers.insert(q.question, q.parts().join(','));
        card.answers.insert(q.question, q.parts().join(", "));
    }
    QJsonObject input = card.input;
    input.insert("answers", answers);
    finish(card, "answered", {{"behavior", "allow"}, {"updatedInput", input}});
}

// "rule": only what the suggested rule names (a command); "tool": every use of the tool.
QString ClaudeAsks::alwaysScope(const Card &card) {
    return alwaysRule(card).isEmpty() ? QStringLiteral("tool") : QStringLiteral("rule");
}

// The `ruleContent` of the first suggested rule: the command, path or pattern it is limited to.
QString ClaudeAsks::alwaysRule(const Card &card) {
    for (const QJsonValue &rule : alwaysRules(card)) {
        for (const QJsonValue &entry : rule.toObject().value("rules").toArray()) {
            const QString content = str(entry.toObject().value("ruleContent"));
            if (!content.isEmpty())
                return content;
        }
    }
    return {};
}

QVariantMap ClaudeAsks::variant(const Card &card) const {
    QVariantList questions;
    for (const Question &q : card.questions) {
        QVariantList options;
        for (const auto &option : q.options)
            options << QVariantMap{{"label", option.first}, {"description", option.second}};
        questions << QVariantMap{{"question", q.question},
                                 {"header", q.header},
                                 {"multiSelect", q.multiSelect},
                                 {"options", options},
                                 {"selected", q.selected},
                                 {"allowsOther", true},
                                 {"other", q.other}};
    }
    return {{"id", card.id},
            {"kind", card.kind},
            {"state", card.state},
            {"turnId", card.turnId},
            {"tool", card.tool},
            {"toolUseId", card.toolUseId},
            {"entry", card.entry.toVariant()},
            {"description", card.description},
            {"reason", card.reason},
            {"canAlways", card.canAlways},
            {"alwaysScope", alwaysScope(card)},
            {"alwaysRule", alwaysRule(card)},
            {"questions", questions},
            {"submittable", submittable(card)},
            {"plan", card.plan},
            {"planFile", card.planFile},
            {"answers", card.answers}};
}

QVariantList ClaudeAsks::pending() const {
    QVariantList out;
    for (const Card &card : m_cards)
        if (card.state == "pending")
            out << variant(card);
    return out;
}

QVariantList ClaudeAsks::cards(const QString &turnId) const {
    QVariantList out;
    for (const Card &card : m_cards)
        if (card.turnId == turnId)
            out << variant(card);
    return out;
}

int ClaudeAsks::pendingCount() const {
    int count = 0;
    for (const Card &card : m_cards)
        count += card.state == "pending";
    return count;
}

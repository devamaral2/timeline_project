#pragma once

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QList>
#include <QObject>
#include <QVariantList>
#include <QVariantMap>

#include "domain.h"

// What the CLI asks the host while a turn runs (ticket 274): permission to use a tool
// (`can_use_tool`), a multiple choice question (the AskUserQuestion tool) and the approval of
// a plan (ExitPlanMode). Each request becomes a card in the Turn that was running; answering it
// turns into the body of the control response (`reply`), and the card stays in the turn with
// what was answered.
//
// Card (`cards()`, `pending()`, `asked`): {id (the CLI's request id), kind
// (permission|question|plan), state (pending|allowed|allowedAlways|denied|answered|cancelled),
// turnId, tool (display name), toolUseId, alwaysScope ("tool": "allow always" lets every use of the tool
// through for the session, "rule": only what alwaysRule names), entry (the tool call as a trace entry, with the diff
// of a write: see claudeToolPreview), description, reason, canAlways, questions [{question,
// header, multiSelect, options [{label, description}], selected [labels], allowsOther, other}],
// submittable, plan,
// planFile, answers {question: label}}.
//
// The protocol facts (.agents/local/claude-code/protocol.md, section 4):
//   - allow once  = {behavior: allow, updatedInput: <the input>}
//   - allow always = the same plus `updatedPermissions` and decisionClassification
//     user_permanent. Only rules, only for this session: the `addRules` the CLI suggested with
//     the destination rewritten to `session` (a suggestion for `localSettings` would write a
//     file into the user's repository, `setMode` and `addDirectories` would widen the whole
//     session). A tool whose suggestions carry no rule (Write and Edit only suggest the
//     accept-edits mode) gets a rule for the tool itself, for the session.
//   - deny = {behavior: deny, message, interrupt: false}
//   - a question = allow with `updatedInput.answers` keyed by the exact question strings; the value
//     is the chosen label (multiple choice: the labels joined with commas), and the user's free
//     text ("Other") stands in the same place, as the CLI's own terminal does (unverified with a
//     live model: protocol.md only says "optional annotations, free text in response").
class ClaudeAsks : public QObject {
    Q_OBJECT

public:
    explicit ClaudeAsks(QObject *parent = nullptr) : QObject(parent) {}

    // A request of the CLI. False when it is not one this module answers (the caller
    // refuses it, so the CLI never waits for it). `turnId` is the turn that is running,
    // `cwd` shortens the paths the card shows.
    bool ask(const QString &requestId, const QJsonObject &request, const QString &turnId, const QString &cwd);
    // A permission card for a tool call of a program that is not Claude Code (ADR 0089): `tool` is its display name, `entry` the call as a
    // trace entry (with the diff of an edit), `description` the program's own words for it. It never offers "always": the app
    // decides nothing for the person, and a rule that outlives the session is not the app's to write. The reply is
    // {behavior: allow|deny}; the program's client turns that into its own option.
    bool askPermission(const QString &requestId, const QString &tool, const TraceEntry &entry, const QString &description, const QString &turnId);
    // The CLI withdrew a request (the turn was interrupted).
    void withdraw(const QString &requestId);
    // The process ended: whatever is still pending will never be answered.
    void cancelAll();

    // "once", "always" (only when the card offers it, else it is "once") or "deny". A
    // question answered "once" is not valid: pick the options. Does nothing for a card
    // that is not pending.
    void answer(const QString &requestId, const QString &choice);
    // Selects an option of a question: a single choice question keeps the last one, a multiple
    // choice one toggles. When the card is exactly one single choice question it is answered
    // at once.
    void chooseOption(const QString &requestId, int question, const QString &label);
    // The user's own words for a question (the "Other" of the CLI's tool): they take the place of the
    // pick of a single choice question and join the options of a multiple choice one. Blank text
    // takes them back. Answers at once like chooseOption when the card is one single choice question.
    void setOther(const QString &requestId, int question, const QString &text);
    // Sends the selected options and free texts (every question needs one of them).
    void submitQuestion(const QString &requestId);

    // The cards waiting for an answer, oldest first.
    QVariantList pending() const;
    // The cards of a turn, answered or not, in the order they were asked.
    QVariantList cards(const QString &turnId) const;
    int pendingCount() const;

signals:
    void changed();
    // A card that waits for an answer was made.
    void asked(const QVariantMap &card);
    // The body of the answer, for the control response of this request id.
    void reply(const QString &requestId, const QJsonObject &body);

private:
    struct Question {
        QString question;
        QString header;
        bool multiSelect = false;
        QList<QPair<QString, QString>> options; // label, description
        QStringList selected;
        QString other; // the user's own words, trimmed
        // What goes back for the question and what the card shows afterwards.
        QStringList parts() const { return other.isEmpty() ? selected : QStringList(selected) << other; }
    };
    struct Card {
        QString id;
        QString kind;
        QString state = "pending";
        QString turnId;
        QString tool;
        QString toolUseId;
        QJsonObject input;
        TraceEntry entry;
        QString description;
        QString reason;
        bool canAlways = false;
        QJsonArray suggestions;
        QList<Question> questions;
        QString plan;
        QString planFile;
        QVariantMap answers;
    };

    static QJsonArray alwaysRules(const Card &card);
    static QString alwaysScope(const Card &card);
    static QString alwaysRule(const Card &card);
    Card *find(const QString &requestId);
    QVariantMap variant(const Card &card) const;
    bool submittable(const Card &card) const;
    void finish(Card &card, const QString &state, const QJsonObject &body);
    void answerQuestions(Card &card);

    QList<Card> m_cards;
};

#include "demo.h"

#include <QTimeZone>

#include "agenda.h"

namespace Demo {

const char *const kUrl = "http://demo.candeia.invalid";

namespace {

// Made-up chat tasks, one or more in every drawer and a few runs in progress.
void seedTasks(FakeApiClient &api) {
    auto chat = [](const QString &id, const QString &name, const QString &status, const QString &situation,
                   const QString &project, const QString &startedAt = {}) {
        TaskItem task;
        task.id = "01DEMOCHAT" + id.rightJustified(16, '0');
        task.actor = "agent";
        task.kind = "chat";
        task.status = status;
        task.name = name;
        task.situation = situation;
        task.projectName = project;
        task.personal = project == "diario";
        task.startedAt = startedAt;
        return task;
    };
    TaskItem hermesReview = chat("1", "Plan the SQLite migration for the API", "completed", "to_review", "timeline_project");
    hermesReview.hermes = true;
    TaskItem modelReview = chat("2", "Compare Qt Quick Controls styles for the desktop app", "completed", "to_review", "omarchy-notes");
    modelReview.modelProvider = "anthropic";
    TaskItem waiting = chat("3", "Which calendar should the reminders use?", "waiting", {}, "casa");
    TaskItem laterOne = chat("4", "Draft the weekly review", "completed", "bookmarked", "diario");
    laterOne.hermes = true;
    TaskItem laterTwo = chat("5", "Sort the router firmware notes", "completed", "bookmarked", "omarchy-notes");
    laterTwo.modelProvider = "openai";
    TaskItem doneOne = chat("6", "Summarise the Hyprland config reload talk", "completed", "reviewed", "omarchy-notes");
    doneOne.modelProvider = "openrouter";
    TaskItem doneTwo = chat("7", "Morning summary", "completed", "reviewed", "diario");
    TaskItem doneThree = chat("8", "Rename the worktree helpers and check every caller in the repository", "completed", "reviewed", "timeline_project");
    TaskItem runOne = chat("9", "Write the tests for the task drawers", "running", {}, "timeline_project", "2026-12-05T11:00:00.000Z");
    runOne.modelProvider = "anthropic";
    TaskItem runTwo = chat("10", "Check the grocery list against the pantry", "queued", {}, "casa", "2026-12-05T10:30:00.000Z");
    runTwo.hermes = true;
    TaskItem deploy = chat("11", "Deploy the preview", "running", {}, "timeline_project", "2026-12-05T10:00:00.000Z");
    deploy.kind = "deploy";
    api.setTasks({hermesReview, modelReview, waiting, laterOne, laterTwo, doneOne, doneTwo, doneThree, runOne, runTwo, deploy});
}

// Made-up blocks for today (Sao Paulo), one of them running at this very moment
// and one that is a chat task.
void seedAgenda(FakeApiClient &api) {
    const QDateTime now = QDateTime::currentDateTimeUtc();
    const QDate day = Agenda::dayOf(now);
    auto at = [day](int hour, int minute) {
        return QDateTime(day, QTime(hour, minute), QTimeZone(Agenda::zoneName())).toUTC().toString(Qt::ISODateWithMs);
    };
    auto iso = [](const QDateTime &instant) { return instant.toUTC().toString(Qt::ISODateWithMs); };
    auto make = [](const QString &id, const QString &name, const QString &start, const QString &finish,
                   const QString &project, const QString &kind = "common") {
        TaskItem block;
        block.id = "01DEMOBLOCK" + id.rightJustified(14, '0');
        block.actor = kind == "chat" ? "agent" : "human";
        block.kind = kind;
        block.status = kind == "chat" ? "completed" : "todo";
        block.name = name;
        block.projectName = project;
        block.personal = project == "diario";
        block.startedAt = start;
        block.estimatedFinishAt = finish;
        return block;
    };
    TaskItem chat = make("5", "Plan the SQLite migration for the API", at(16, 0), at(17, 30), "timeline_project", "chat");
    chat.id = "01DEMOCHAT" + QString("1").rightJustified(16, '0');
    chat.situation = "to_review";
    api.setAgendaBlocks({make("1", "Pay the rent", at(0, 0), {}, "casa"),
                         make("2", "Morning run", at(6, 30), at(7, 30), "diario"),
                         make("3", "Weekly review with the team", at(9, 0), at(10, 0), "timeline_project"),
                         make("4", "Review the desktop design", iso(now.addSecs(-30 * 60)), iso(now.addSecs(30 * 60)),
                              "timeline_project"),
                         chat,
                         make("6", "Groceries", at(18, 30), at(19, 30), "casa"),
                         make("7", "Read the router firmware notes", at(21, 0), at(22, 0), "omarchy-notes")});
}

// Made-up artifacts, one of each common type.
void seedArtifacts(FakeApiClient &api) {
    auto make = [](const QString &id, const QString &name, const QString &type, const QString &body,
                   const QString &project) {
        Artifact artifact;
        artifact.id = "01DEMOART" + id.rightJustified(17, '0');
        artifact.name = name;
        artifact.type = type;
        artifact.body = body;
        artifact.projectName = project;
        artifact.personal = project == "diario";
        return artifact;
    };
    api.setArtifacts({
        make("1", "Router firmware notes", "text",
             "# Firmware\n\nThe **router** runs a build from last spring. The [changelog](http://example.invalid) lists two fixes for the Wi-Fi drops.",
             "omarchy-notes"),
        make("2", "Resumo do e-mail da semana", "email_summary",
             "Three replies are waiting: the landlord confirmed the date, the bank asked for a document and the school sent the calendar.",
             "diario"),
        make("3", "Linux desktop news", "news",
             "- Hyprland ships a new minor release\n- Qt 6.12 lands in the repositories\n- A new terminal wins the poll", "omarchy-notes"),
        make("4", "Grupo da família", "whatsapp_summary",
             "Everyone agreed on Sunday lunch at noon. Ana brings dessert and asks who can pick up the grandparents.", "casa"),
        make("5", "Talk: building native apps with Qt Quick", "youtube_transcript",
             "**Speaker 1:** Today we look at how a declarative UI stays fast when the data model is plain C++ objects.",
             "timeline_project"),
        make("6", "Lunch", "food", {}, "diario"),
        make("7", "Night of Thursday", "sleep", {}, "diario"),
        make("8", "Release checklist", "text", "1. Run the tests\n2. Tag the commit\n3. Publish the build", "timeline_project"),
    });
}

} // namespace

void seed(FakeApiClient &api, MemorySessionStore &store) {
    const UserInfo user{"01DEMOUSER000000000000000", "demo@candeia.app", "Demo"};
    api.setAccount(user, "demo");
    api.setProjects({
        {"01DEMOPROJECT0000000000001", "diario", true},
        {"01DEMOPROJECT0000000000002", "timeline_project", false},
        {"01DEMOPROJECT0000000000003", "omarchy-notes", false},
        {"01DEMOPROJECT0000000000004", "casa", false},
    });
    seedTasks(api);
    seedAgenda(api);
    seedArtifacts(api);
    store.put({"demo-access", "demo-refresh", user.userId, user.email, user.name, api.baseUrl()});
}

} // namespace Demo

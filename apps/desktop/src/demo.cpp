#include "demo.h"
#include "claudeopener.h"

#include "filetree.h"
#include "folderlinks.h"
#include "session.h"
#include "terminal.h"

#include <QBuffer>
#include <QDateTime>
#include <QImage>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMap>
#include <QTimeZone>
#include <QTimer>

#include "agenda.h"
namespace {

const char *const kFinishedId = "01DEMOCONVERSATION00000001";
const char *const kRunningId = "01DEMOCHAT0000000000000002";

// Two made-up conversations in the server's own JSON: a finished one with a
// trace, steps and an artifact, and one still running.
const char *const kFinished = R"json({
  "id": "01DEMOCONVERSATION00000001", "kind": "chat", "route": "steps", "status": "completed",
  "title": "Resumo da semana de estudos", "project": {"id": "01DEMOPROJECT0000000000002", "name": "timeline_project", "personal": false, "glyph": "branch", "hue": 227},
  "turnId": "demo-turn-2",
  "turns": [
    {"id": "demo-turn-1", "route": "steps", "status": "completed", "text": "O que tenho na agenda de quinta?",
     "message": "Quinta-feira tem **dois blocos**: revisão de notas às 9h e um bloco livre à tarde.",
     "steps": [{"id": "s1", "agent": "query", "label": "Consultando a agenda", "status": "completed"}],
     "trace": {"route": "steps", "status": "done", "durationMs": 1800, "fields": [], "entries": []},
     "answeredBy": {"provider": "anthropic", "model": "claude-haiku-5-5"}},
    {"id": "demo-turn-2", "route": "steps", "status": "completed",
     "text": "@Notas de estudo (artefato:01DEMOARTIFACT00000000001)\nResuma o que estudei esta semana e guarde num artefato.",
     "message": "Pronto. Resumi a semana em **três tópicos**:\n\n1. **Qt Quick**: delegates, modelos em C++ e `TextEdit` para entrada de várias linhas.\n2. **Rede**: autenticação por token e atualização periódica.\n3. **Tema**: cores derivadas da paleta do Omarchy.\n\nSalvei o resumo no artefato abaixo e rodei um comando para conferir o preview em `https://demo.braid.local:8443`.",
     "steps": [{"id": "s2", "agent": "query", "label": "Lendo as notas", "status": "completed"},
               {"id": "s3", "agent": "writer", "label": "Escrevendo o resumo", "status": "completed"}],
     "entities": [{"kind": "artifact", "id": "01DEMOARTIFACT00000000002", "name": "Resumo da semana", "artifactType": "text", "operation": "create", "linkedTo": []}],
     "trace": {"route": "steps", "status": "done", "durationMs": 2200, "fields": [{"label": "Tokens de entrada", "value": "12.345"}, {"label": "Tokens lidos do cache", "value": "98.600"}, {"label": "Tokens de saída", "value": "1.480"}],
       "entries": [
         {"id": "e1", "kind": "routing", "label": "Escolheu o agente", "source": "router", "summary": "notas e escrita", "status": "done", "durationMs": 120},
         {"id": "e2", "kind": "tool", "label": "Leu um arquivo", "source": "read", "summary": "notas/semana-49.md", "status": "done", "durationMs": 80},
         {"id": "e3", "kind": "tool", "label": "Executou um comando", "source": "bash", "summary": "curl -sI https://demo.braid.local:8443", "status": "done", "durationMs": 340},
         {"id": "e5", "kind": "agent", "label": "Subagente", "source": "claude-haiku-5-5", "summary": "Revisar as notas da semana em busca de repetições", "status": "done", "durationMs": 5400},
         {"id": "e4", "kind": "answer", "label": "Respondeu", "source": "claude-haiku-5-5", "summary": "resumo em três tópicos", "status": "done", "durationMs": 1600}]},
     "answeredBy": {"provider": "anthropic", "model": "claude-haiku-5-5"}}
  ]
})json";

const char *const kRunning = R"json({
  "id": "01DEMOCHAT0000000000000002", "kind": "chat", "route": "model", "status": "running",
  "title": "Refatorar a fila de turnos", "project": {"id": "01DEMOPROJECT0000000000002", "name": "timeline_project", "personal": false, "glyph": "branch", "hue": 227},
  "turnId": "demo-turn-3", "model": {"provider": "anthropic", "model": "claude-opus-5-5", "effort": "high"},
  "turns": [
    {"id": "demo-turn-3", "route": "model", "status": "running", "text": "Refatore a fila de turnos para usar SQLite e mantenha os testes passando.",
     "progress": "Executando comando",
     "trace": {"route": "model", "status": "running", "fields": [],
       "entries": [{"id": "r1", "kind": "tool", "label": "Executou um comando", "source": "bash", "summary": "pnpm test", "status": "running"}]},
     "answeredBy": {"provider": "anthropic", "model": "claude-opus-5-5"}}
  ]
})json";

RequestDto parse(const char *json) {
    return RequestDto::fromJson(QJsonDocument::fromJson(json).object());
}

// The made-up server's catalog of the project mark, with only the glyphs its
// projects use (`knot` is the one a new project gets).
const char *const kMarkCatalog = R"json({
  "version": "demo", "grid": 16, "strokeWidth": 1.4, "categories": [], "colors": [],
  "glyphs": [
    {"id": "knot", "paths": ["M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4", "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7 -1.7V5.8ZM10.2 5.8h1.7a1.6 1.6 0 1 0 -1.7 -1.7V5.8ZM5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7ZM10.2 10.2h1.7a1.6 1.6 0 1 1 -1.7 1.7v-1.7Z"]},
    {"id": "tile", "paths": ["M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z", "M7.2 2.5L7.2 13.5", "M7.2 8L13.5 8"]},
    {"id": "branch", "paths": ["M2.5 5h3.2l4.2 6h3.6", "M9.9 5h3.6"]},
    {"id": "wave", "paths": ["M2 8.2c1.4 -3.4 3.2 -3.4 4.4 0s3 3.4 4.4 0 2.2 -2.2 3.2 -0.2"]},
    {"id": "pentagon", "paths": ["M8 2.2L13.5 6.2L11.4 12.7H4.6L2.5 6.2Z"]}
  ]
})json";

// The made-up projects and the mark of each.
const QList<Project> &demoProjects() {
    static const QList<Project> projects{
        {"01DEMOPROJECT0000000000001", "diario", true, "wave", -1},
        {"01DEMOPROJECT0000000000002", "timeline_project", false, "branch", 227},
        {"01DEMOPROJECT0000000000003", "omarchy-notes", false, "tile", 301},
        {"01DEMOPROJECT0000000000004", "casa", false, "pentagon", 196},
    };
    return projects;
}

Project demoProject(const QString &name) {
    for (const Project &project : demoProjects())
        if (project.name == name)
            return project;
    return {};
}

// The project reference of a made-up card or artifact.
template <typename T>
void setProject(T &item, const QString &name) {
    const Project project = demoProject(name);
    item.projectName = project.name;
    item.personal = project.personal;
    item.projectGlyph = project.glyph;
    item.projectHue = project.hue;
}

} // namespace

namespace Demo {

const char *const kUrl = "https://demo.candeia.invalid";

namespace {

// What the Project panel shows for the demo conversation's project.
void seedProject(FakeApiClient &api) {
    ProjectDetails details;
    details.project = demoProject("timeline_project");
    details.description = "O app de linha do tempo e tarefas, com a web, o Android e este desktop.";
    auto task = [](const QString &id, const QString &name, const QString &kind) {
        TaskItem item;
        item.id = id;
        item.name = name;
        item.kind = kind;
        return item;
    };
    details.tasks = {task("01DEMOCHAT0000000000000002", "Refatorar a fila de turnos", "chat"),
                     task("01DEMOCONVERSATION00000001", "Resumo da semana de estudos", "chat"),
                     task("01DEMOTASK00000000000001", "Revisar o desenho do desktop", "common")};
    details.tasksTotal = 14;
    Artifact notes;
    notes.id = "01DEMOARTIFACT00000000002";
    notes.name = "Resumo da semana";
    notes.type = "text";
    Artifact checklist;
    checklist.id = "01DEMOART00000000000000008";
    checklist.name = "Release checklist";
    checklist.type = "text";
    details.artifacts = {notes, checklist};
    details.artifactsTotal = 5;
    api.setProjectDetails(details);
}

// Made-up conversations, and what the composer offers to choose from.
void seedChats(FakeApiClient &api) {
    api.setRequests({parse(kFinished), parse(kRunning)});
    const QStringList levels{"low", "medium", "high", "max"};
    const auto anthropic = [&levels](const QString &name, const QString &id) {
        return CompanyModel{"anthropic/" + id, name, {{"anthropic", "Anthropic", id, levels}}};
    };
    ModelOptions options;
    options.companies = {{"openai", "OpenAI",
                          {{"openai/gpt-6.2-sol", "GPT 6.2 Sol",
                            {{"openai", "OpenAI", "gpt-6.2-sol", levels},
                             {"openrouter", "OpenRouter", "openai/gpt-6.2-sol", {"none", "low", "high"}}}}}},
                         {"anthropic", "Anthropic",
                          {anthropic("Haiku 5.5", "claude-haiku-5-5"), anthropic("Opus 5.5", "claude-opus-5-5"),
                           anthropic("Sonnet 5.5", "claude-sonnet-5-5")}}};
    options.defaults = {"anthropic", "claude-haiku-5-5", "medium"};
    api.setModelOptions(options);
    api.setArtifactChoices({{"01DEMOARTIFACT00000000001", "Notas de estudo", "text"},
                            {"01DEMOARTIFACT00000000002", "Resumo da semana", "text"},
                            {"01DEMOARTIFACT00000000003", "Resumo do e-mail do banco", "email_summary"}});
}

// The threads: one or more in every drawer, and a few runs in progress.
void seedThreads(FakeApiClient &api) {
    const QDateTime now = QDateTime::currentDateTimeUtc();
    const auto thread = [now](const QString &id, const QString &title, const QString &status, const QString &situation,
                              const QString &project, int minutesAgo) {
        ThreadItem item;
        item.id = "01DEMOCHAT" + id.rightJustified(16, '0');
        item.kind = "chat";
        item.title = title;
        item.status = status;
        item.situation = situation;
        item.projectId = demoProject(project).id;
        item.updatedAt = now.addSecs(-minutesAgo * 60).toString(Qt::ISODateWithMs);
        item.startedAt = item.updatedAt;
        return item;
    };
    // The first and the last in-progress thread are the two demo conversations
    // (same id, title and project), so a click shows their real turns.
    ThreadItem finished = thread("1", "Resumo da semana de estudos", "completed", "awaiting_review", "timeline_project", 60);
    finished.id = kFinishedId;
    ThreadItem running = thread("9", "Refatorar a fila de turnos", "running", "awaiting_review", "timeline_project", 2);
    running.id = kRunningId;
    ThreadItem transcription = thread("20", "Transcrição da reunião de quinta", "completed", "awaiting_review", "omarchy-notes", 1620);
    transcription.kind = "run";
    ThreadItem reminder = thread("21", "Remind me to renew the passport", {}, "reserved", "casa", 1800);
    reminder.kind = "routine";
    reminder.scheduled = true;
    ThreadItem morning = thread("22", "Morning summary", "completed", "routines", "diario", 480);
    morning.kind = "routine";
    morning.scheduled = true;
    ThreadItem news = thread("23", "Friday news digest", {}, "routines", "omarchy-notes", 4320);
    news.kind = "routine";
    news.scheduled = true;
    news.awaitingActivation = true;
    api.setThreads({
        finished,
        thread("3", "Which calendar should the reminders use?", "waiting", "awaiting_review", "casa", 180),
        thread("17", "Rebuild the search index", "interrupted", "awaiting_review", "timeline_project", 360),
        thread("12", "Compare Qt Quick Controls styles for the desktop app", "failed", "awaiting_review", "omarchy-notes", 1560),
        transcription,
        thread("4", "Draft the weekly review", "completed", "reserved", "diario", 3000),
        thread("5", "Sort the router firmware notes", "completed", "reserved", "omarchy-notes", 4440),
        reminder,
        morning,
        news,
        thread("6", "Summarise the Hyprland config reload talk", "completed", "finished", "omarchy-notes", 5760),
        thread("8", "Rename the worktree helpers and check every caller in the repository", "completed", "finished", "timeline_project", 7200),
        thread("18", "Plan the trip to Gramado", "cancelled", "finished", "casa", 576000),
        running,
        thread("10", "Check the grocery list against the pantry", "queued", "awaiting_review", "casa", 3),
        thread("19", "Which plants need water this week?", "preparing", "awaiting_review", "casa", 4),
    });
    // Ticket 288: chats with the Claude Code of a computer, one done and one still working. The
    // demo has no session of theirs on disk, so they open read only.
    const Project project = demoProject("timeline_project");
    auto localTurn = [](const QString &id, const QString &message, const QString &status, const QString &answer) {
        LocalTurnReport turn;
        turn.id = id;
        turn.message = message;
        turn.status = status;
        turn.answer = answer;
        turn.startedAt = "2026-12-05T08:00:00.000Z";
        return turn;
    };
    api.seedLocalChat("5e55a10e-demo-4288-8288-000000000001", project,
                      {localTurn("demo-local-1", "Why does the preview port change?", "completed",
                                 "Each worktree gets its own port, kept in `.env.local`.")});
    api.seedLocalChat("5e55a10e-demo-4288-8288-000000000002", project,
                      {localTurn("demo-local-2", "Run the tests of the timeline package", "running", {})});
}

// The person's own tasks: every kind and priority, one late, a series, one with subtasks, and the closed ones.
void seedTasks(FakeApiClient &api) {
    const QDate today = Agenda::dayOf(QDateTime::currentDateTimeUtc());
    // An hour of the day `days` from today; local midnight means the day, with no hour.
    const auto at = [today](int days, int hour = 0, int minute = 0) {
        return QDateTime(today.addDays(days), QTime(hour, minute), QTimeZone(Agenda::zoneName())).toUTC().toString(Qt::ISODateWithMs);
    };
    const auto task = [](const QString &id, const QString &name, const QString &project, const QString &priority,
                         const QString &startedAt, const QString &kind = "common", const QString &status = "todo") {
        TaskItem item;
        item.id = "01DEMOTASK" + id.rightJustified(16, '0');
        item.kind = kind;
        item.status = status;
        item.name = name;
        setProject(item, project);
        item.priority = priority;
        item.startedAt = startedAt;
        return item;
    };
    const auto repeats = [today](TaskItem item, const QString &frequency, int byWeekday, const QString &timeOfDay) {
        item.recurrence.id = "series-" + item.id;
        item.recurrence.occurrenceOn = today.toString(Qt::ISODate);
        item.recurrence.frequency = frequency;
        item.recurrence.byWeekday = byWeekday;
        item.recurrence.timeOfDay = timeOfDay;
        return item;
    };
    TaskItem rent = task("1", "Pay the rent", "casa", "urgent", at(-2));
    rent.tags = {"bills"};
    TaskItem trip = task("4", "Plan the trip to Gramado", "casa", "medium", at(3));
    trip.longRunning = true;
    trip.estimatedFinishAt = at(12);
    TaskItem hotel = task("5", "Book the hotel", "casa", "medium", {}, "common", "done");
    TaskItem car = task("6", "Rent the car", "casa", "medium", at(2, 10));
    TaskItem route = task("7", "Choose the route through the mountains", "casa", "medium", {});
    for (TaskItem *subtask : {&hotel, &car, &route})
        subtask->parentTaskId = trip.id;
    api.setTrackedTasks({
        rent,
        repeats(task("2", "Morning run", "diario", "medium", at(0, 6, 30), "training"), "weekly", 0b0101010, "06:30"),
        task("3", "Review the desktop design with the team", "timeline_project", "high", at(0, 16)),
        repeats(task("8", "Lunch", "diario", "low", at(0, 12), "meal"), "daily", 0, "12:00"),
        repeats(task("9", "Sleep", "diario", "low", at(0, 22, 30), "sleep"), "daily", 0, "22:30"),
        trip,
        hotel,
        car,
        route,
        task("10", "Read the router firmware notes", "omarchy-notes", "low", {}),
        task("11", "Learn to make sourdough bread", "diario", "low", {}, "common", "reserved"),
        task("12", "Groceries", "casa", "medium", at(-1, 18, 30), "common", "done"),
        task("13", "Call the internet provider", "casa", "medium", at(-3, 9), "common", "cancel"),
    });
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
        block.kind = kind;
        block.status = kind == "chat" ? "completed" : "todo";
        block.name = name;
        setProject(block, project);
        block.startedAt = start;
        block.estimatedFinishAt = finish;
        return block;
    };
    TaskItem chat = make("5", "Resumo da semana de estudos", at(16, 0), at(17, 30), "timeline_project", "chat");
    chat.id = kFinishedId;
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
        setProject(artifact, project);
        return artifact;
    };
    // The two artifacts the demo conversation points at (also what "@ Attach" lists).
    auto linked = [](const QString &id, const QString &name, const QString &body) {
        Artifact artifact;
        artifact.id = id;
        artifact.name = name;
        artifact.type = "text";
        artifact.body = body;
        setProject(artifact, "timeline_project");
        return artifact;
    };
    api.setArtifacts({
        linked("01DEMOARTIFACT00000000001", "Notas de estudo",
               "# Notas de estudo\n\n- Delegates e modelos em C++\n- Autenticação por token\n- Cores derivadas da paleta"),
        linked("01DEMOARTIFACT00000000002", "Resumo da semana",
               "# Resumo da semana\n\nEsta semana foi de **três frentes**:\n\n1. **Qt Quick**: delegates, modelos em C++ e `TextEdit` para entrada de várias linhas.\n2. **Rede**: autenticação por token e atualização periódica.\n3. **Tema**: cores derivadas da paleta do Omarchy.\n\n## Próximos passos\n\n- Terminar a barra direita\n- Ligar o terminal ao worktree\n\n> Salvo pelo agente a partir das notas de estudo."),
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
    api.setProjects(demoProjects());
    api.setMarkCatalog(QJsonDocument::fromJson(kMarkCatalog).object());
    seedChats(api);
    seedProject(api);
    seedThreads(api);
    seedTasks(api);
    seedAgenda(api);
    seedArtifacts(api);
    store.put({"demo-access", "demo-refresh", user.userId, user.email, user.name, api.baseUrl()});
}


const char *const kReposRoot = "/demo/projects";
const char *const kConversationId = "01DEMOCONVERSATION00000001";
const char *const kConversationProject = "timeline_project";

Project conversationProject() {
    return demoProject(kConversationProject);
}

namespace {

struct DemoCommit {
    const char *hash;
    const char *author;
    qint64 time;
    const char *subject;
    const char *body;
};

struct DemoWorktree {
    QString path;
    QString branch;
    int count;
    QList<DemoCommit> commits;
    bool modules, database, servers;
    QString slug;
};

QList<DemoWorktree> worktreesOf(const QString &repo) {
    const qint64 now = 1795000000;
    return {
        {repo, "main", 6,
         {{"4f1c9d2e8a7b", "Rafa", now - 3600 * 5, "Merge the agenda day summary", "Shows the next block first."},
          {"b82e0a13c9d4", "Rafa", now - 3600 * 26, "Keep the sidebar mode between runs", ""},
          {"91d3f7a0b6c2", "Rafa", now - 3600 * 50, "Fix the Drive upload retry", "The second attempt reused a spent token."},
          {"0c7a45e1f3b8", "Rafa", now - 3600 * 74, "Add the artifact snippet to the list row", ""},
          {"e5b60d8c2a91", "Rafa", now - 3600 * 120, "Group tasks by project colour", "Same hash rule as web and Android."},
          {"3a9f1b7d4e60", "Rafa", now - 3600 * 190, "Bump the Node toolchain", ""}},
         true, true, true, "main"},
        {repo + "/.worktrees/agenda-redesign", "feat/agenda-redesign", 3,
         {{"d4e8a1c6f290", "Rafa", now - 1800, "Draw the current block with a brand rail", "Matches the Harmonia exploration."},
          {"7b0c93e5a1d8", "Rafa", now - 3600 * 3, "Read the day from the agenda endpoint", ""},
          {"a1f6d2c8e473", "Rafa", now - 3600 * 7, "Start the agenda redesign branch", "Empty state first, rows next."}},
         true, true, true, "agenda-redesign"},
        {repo + "/.worktrees/fix-sync", "fix/sync-retry", 1,
         {{"5c2e7f9a0b31", "Rafa", now - 3600 * 30, "Retry the sync once after a refresh", ""}},
         false, false, false, "fix-sync"},
    };
}

QString log() {
    QString text;
    const QStringList lines = {
        "@repo/sqlite:build: cache hit, replaying logs",
        "@repo/contracts:build: cache miss, executing",
        "@repo/theme:build: cache hit, replaying logs",
        "@repo/api:dev: $ tsx watch src/main.ts",
        "@repo/auth:dev: $ tsx watch src/main.ts",
        "@repo/web:dev:   VITE v6.0.3  ready in 812 ms",
        "@repo/web:dev:   Local:   http://localhost:3010/",
        "@repo/api:dev: listening on 127.0.0.1:3011",
        "@repo/auth:dev: listening on 127.0.0.1:3012",
        "@repo/web:dev: [vite] hmr update /src/components/agenda/Block.tsx",
        "@repo/web:dev: [vite] hmr update /src/components/agenda/Day.tsx",
        "@repo/api:dev: GET /api/agenda/day 200 14ms",
        "@repo/api:dev: GET /api/tasks/tracked 200 9ms",
        "@repo/web:dev: [vite] page reload src/styles/globals.css",
        "@repo/api:dev: GET /api/agenda/day 200 11ms",
    };
    for (int round = 0; round < 3; ++round)
        for (const QString &line : lines)
            text += line + "\n";
    return text;
}

const QString record(const DemoCommit &commit) {
    return QString(commit.hash) + QChar(0x1f) + commit.author + QChar(0x1f) + QString::number(commit.time) + QChar(0x1f)
           + commit.subject + QChar(0x1f) + commit.body + QChar(0x1e) + "\n";
}

} // namespace

// The repository of the demo Claude Code Sessions (ticket 273: the right bar follows their folder).
const char *const kClaudeRepo = "/home/demo/projects/atlas";

void seedRunner(FakeLocalRunner &runner) {
    const QString root = kReposRoot;
    QStringList repos;
    for (const char *project : {"timeline_project", "omarchy-notes", "casa"})
        repos << root + "/" + project;
    repos << kClaudeRepo;
    for (const QString &repo : repos) {
        runner.setDir(repo, {});
        runner.setExists(repo + "/.git");
        for (const DemoWorktree &worktree : worktreesOf(repo)) {
            if (worktree.modules)
                runner.setDir(worktree.path + "/node_modules", {});
            if (worktree.database)
                runner.setFile(worktree.path + "/.data/api.sqlite", "");
            if (worktree.servers) {
                runner.setFile(worktree.path + "/.agents/runtime/dev.pid", "4242\n");
                runner.setFile(worktree.path + "/.agents/runtime/dev.log", log());
            }
            runner.setFile(worktree.path + "/.env.local", "WORKTREE_SLUG=" + worktree.slug + "\n");
        }
    }
    runner.setExists("/proc/4242");
    // Ticket 276: what `git ls-files` lists in a Claude Code Session's folder, for the `@` list.
    ProcessResult files;
    files.exitCode = 0;
    // `-z`: every path ends with a NUL.
    files.out = QStringList({"README.md", "package.json", "src/sync/index.ts", "src/sync/queue.ts", "src/sync/feed.ts",
                             "src/login/redirect.ts", "src/login/session.ts", "tests/sync/queue.test.ts",
                             "tests/login/redirect.test.ts", "docs/release notes.md"})
                    .join(QChar('\0')) + QChar('\0');
    runner.setResult("git -c core.quotepath=off ls-files -z --cached --others --exclude-standard", files);
    runner.setHandler([](const QString &, const QStringList &args, const QString &) {
        ProcessResult result;
        result.exitCode = 1;
        if (args.size() < 3 || args[0] != "-C")
            return result;
        const QString path = args[1];
        const QString repo = path.contains("/.worktrees/") ? path.left(path.indexOf("/.worktrees/")) : path;
        const QList<DemoWorktree> all = worktreesOf(repo);
        const DemoWorktree *current = nullptr;
        for (const DemoWorktree &worktree : all)
            if (worktree.path == path)
                current = &worktree;
        const QString verb = args[2];
        result.exitCode = 0;
        if (verb == "worktree") {
            for (const DemoWorktree &worktree : all)
                result.out += "worktree " + worktree.path + "\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/"
                              + worktree.branch + "\n\n";
        } else if (verb == "rev-parse") {
            result.exitCode = args.last() == "refs/remotes/origin/main" ? 0 : 1;
        } else if (verb == "rev-list" && current) {
            result.out = QString::number(current->count) + "\n";
        } else if (verb == "log" && current) {
            for (const DemoCommit &commit : current->commits)
                result.out += record(commit);
        } else {
            result.exitCode = 1;
        }
        return result;
    });
}

void probe(const QUrl &url, std::function<void(bool)> done) {
    QTimer::singleShot(0, [done = std::move(done), answers = url.host() == "main.braid.local"] { done(answers); });
}


namespace {

DirEntry folder(const QString &name) {
    return {name, true, false, 0};
}
DirEntry doc(const QString &name, qint64 size = 1200) {
    return {name, false, false, size};
}

// One made-up checkout: the folders Files lists, a few files with text, and
// what `git status` says (one modified, one added, one untracked).
void seedCheckout(FakeLocalRunner &runner, const QString &path, bool agenda) {
    runner.setDir(path, {folder("apps"), folder("docs"), folder("node_modules"), folder("packages"), folder("scripts"),
                         doc("AGENTS.md"), doc("package.json"), doc("pnpm-workspace.yaml"), doc("README.md")});
    runner.setDir(path + "/apps", {folder("api"), folder("desktop"), folder("web")});
    runner.setDir(path + "/apps/desktop", {folder("src"), folder("tests"), doc("CMakeLists.txt"), doc("README.md")});
    runner.setDir(path + "/apps/desktop/src",
                  {doc("FilesPanel.qml"), doc("Main.qml"), doc("filetree.cpp"), doc("filetree.h"), doc("logo.png", 4096)});
    runner.setDir(path + "/apps/desktop/tests", {doc("tools_tests.cpp")});
    runner.setDir(path + "/apps/api", {folder("src"), doc("package.json")});
    runner.setDir(path + "/apps/web", {folder("src"), doc("package.json")});
    runner.setDir(path + "/docs", {doc("runbook.md"), doc("mobile-parity.md")});
    runner.setDir(path + "/packages", {folder("contracts"), folder("theme")});
    runner.setDir(path + "/scripts", {doc("notes.md", 300), doc("release.sh")});
    runner.setFile(path + "/README.md", "# Timeline\n\nA personal agent: chat tasks, agenda and artifacts.\n");
    runner.setFile(path + "/package.json",
                   "{\n  \"name\": \"timeline\",\n  \"private\": true,\n  \"scripts\": {\n    \"dev\": \"turbo dev\",\n"
                   "    \"build\": \"turbo build\",\n    \"test\": \"turbo test\"\n  }\n}\n");
    runner.setFile(path + "/apps/desktop/src/Main.qml",
                   "import QtQuick\nimport QtQuick.Controls\n\nApplicationWindow {\n    width: 1280\n    height: 800\n"
                   "    visible: true\n    title: \"Candeia\"\n\n    Shortcut { sequence: \"Alt+1\"; onActivated: workspace.toggleTool(\"files\") }\n"
                   "    Shortcut { sequence: \"Alt+4\"; onActivated: workspace.toggleTool(\"terminal\") }\n}\n");
    runner.setFile(path + "/apps/desktop/src/filetree.h", "#pragma once\n\n// The folder tree of the worktree in front.\nclass FileTree;\n");
    runner.setFile(path + "/apps/desktop/src/logo.png", QString("PNG") + QChar(0) + "binary");
    runner.setFile(path + "/scripts/notes.md", "- check the deploy page\n- reply to the review\n");
    const QString extra = agenda ? " M apps/desktop/src/filetree.h" : "";
    runner.setResult("git -C " + path + " status --porcelain -z --untracked-files=normal",
                     {true, false, 0,
                      QString(" M apps/desktop/src/Main.qml") + QChar(0) + "A  apps/desktop/src/FilesPanel.qml" + QChar(0)
                          + "?? scripts/notes.md" + QChar(0) + (extra.isEmpty() ? QString() : extra + QChar(0)),
                      {}, {}});
}

} // namespace

void seedTools(FakeLocalRunner &runner) {
    const QString root = kReposRoot;
    QStringList repos;
    for (const char *project : {"timeline_project", "omarchy-notes", "casa"})
        repos << root + "/" + project;
    repos << kClaudeRepo;
    for (const QString &repo : repos)
        for (const DemoWorktree &worktree : worktreesOf(repo))
            seedCheckout(runner, worktree.path, worktree.path.contains("agenda"));
}

namespace {

// Walks `paths` in order: opens a folder or selects a file, waiting for each
// to be listed first.
void reveal(FileTree *tree, QStringList paths, int tries = 0) {
    if (paths.isEmpty())
        return;
    for (int row = 0; row < tree->rowCount(); ++row) {
        if (tree->data(tree->index(row), FileTree::PathRole).toString() != paths.first())
            continue;
        paths.removeFirst();
        if (tree->data(tree->index(row), FileTree::IsDirRole).toBool())
            tree->toggle(row);
        else
            tree->select(row);
        QTimer::singleShot(150, tree, [tree, paths] { reveal(tree, paths); });
        return;
    }
    if (tries < 40)
        QTimer::singleShot(100, tree, [tree, paths, tries] { reveal(tree, paths, tries + 1); });
}

} // namespace

void scriptFiles(FileTree &tree) {
    const QString root = QString(kReposRoot) + "/" + kConversationProject;
    const QStringList paths = {root + "/apps", root + "/apps/desktop", root + "/apps/desktop/src",
                               root + "/apps/desktop/src/Main.qml"};
    if (!tree.root().isEmpty()) {
        reveal(&tree, paths);
        return;
    }
    auto *once = new QObject(&tree);
    QObject::connect(&tree, &FileTree::rootChanged, once, [&tree, once, paths] {
        if (tree.root().isEmpty())
            return;
        once->deleteLater();
        reveal(&tree, paths);
    });
}

void scriptTerminal(Terminal &terminal, FakeLocalRunner &runner) {
    auto play = [&terminal, &runner](const QString &command, const QList<QPair<QString, bool>> &chunks, int exitCode) {
        terminal.run(command);
        FakeRunningProcess *process = runner.processes().last();
        for (const auto &chunk : chunks)
            process->emitOutput(chunk.first, chunk.second);
        if (exitCode >= 0)
            process->finish(exitCode);
    };
    auto begin = [&terminal, play] {
        play("git status -sb", {{"## main...origin/main\n M apps/desktop/src/Main.qml\nA  apps/desktop/src/FilesPanel.qml\n?? scripts/notes.md\n", false}}, 0);
        play("pnpm --filter @repo/contracts test", {{"> @repo/contracts@0.1.0 test\n> vitest run\n\n", false},
                                                  {" ✓ src/tasks.test.ts (14 tests) 8ms\n ✓ src/agenda.test.ts (9 tests) 5ms\n\n", false},
                                                  {" Test Files  2 passed (2)\n      Tests  23 passed (23)\n", false}}, 0);
        play("ls apps/mobile", {{"ls: cannot access 'apps/mobile': No such file or directory\n", true}}, 2);
        play("pnpm dev", {{"> turbo dev\n\n@repo/api:dev: listening on 127.0.0.1:3011\n@repo/web:dev:   Local:   http://localhost:3010/\n", false},
                          {"@repo/api:dev: warning: slow query 412ms\n", true}}, -1);
    };
    // The worktree is found a moment after the conversation is set.
    if (terminal.available()) {
        begin();
        return;
    }
    auto *once = new QObject(&terminal);
    QObject::connect(&terminal, &Terminal::cwdChanged, once, [&terminal, once, begin] {
        if (!terminal.available())
            return;
        once->deleteLater();
        begin();
    });
}

void openConversations(Workspace &workspace, Chat &chat) {
    workspace.openConversation(kRunningId, "Refatorar a fila de turnos");
    workspace.openConversation(kFinishedId, "Resumo da semana de estudos");
    chat.toggleTrace("demo-turn-2");
}

} // namespace Demo

namespace {

QString demoSlug(const QString &cwd) {
    QString slug = cwd;
    for (QChar &ch : slug)
        if (ch.unicode() > 127 || !ch.isLetterOrNumber())
            ch = '-';
    return slug;
}

// What the first demo session did (made-up): searched, read, edited a file,
// ran the tests, and sent a subagent that is still working, so a look shows a
// diff, a command with its output, a subagent and the working state.
QByteArray demoConversation(const QString &id, const QString &cwd, const QDateTime &now) {
    QByteArray lines;
    int n = 0;
    QString previous;
    const auto stamp = [&](int secondsAgo) { return now.addSecs(-secondsAgo).toString(Qt::ISODateWithMs); };
    const auto add = [&](const QString &type, int secondsAgo, QJsonObject extra) {
        QJsonObject line{{"type", type}, {"uuid", QString("d1000000-0000-4000-8000-%1").arg(++n, 12, 10, QChar('0'))},
                         {"parentUuid", previous.isEmpty() ? QJsonValue() : QJsonValue(previous)}, {"sessionId", id},
                         {"cwd", cwd}, {"gitBranch", "fix/login-redirect"}, {"timestamp", stamp(secondsAgo)}};
        for (auto it = extra.begin(); it != extra.end(); ++it)
            line[it.key()] = it.value();
        previous = line["uuid"].toString();
        lines += QJsonDocument(line).toJson(QJsonDocument::Compact) + "\n";
    };
    const auto assistant = [&](int secondsAgo, QJsonObject block) {
        // The size of each request grows with the turn, like a real session's.
        const int cached = 38000 + (300 - secondsAgo) * 40;
        add("assistant", secondsAgo,
            {{"message", QJsonObject{{"model", "claude-sonnet-5-5"},
                                     {"role", "assistant"},
                                     {"content", QJsonArray{block}},
                                     {"usage", QJsonObject{{"input_tokens", 6},
                                                           {"cache_read_input_tokens", cached},
                                                           {"cache_creation_input_tokens", 5800},
                                                           {"output_tokens", 180}}}}}});
    };
    const auto call = [&](int secondsAgo, const QString &tool, const QString &name, QJsonObject input) {
        assistant(secondsAgo, {{"type", "tool_use"}, {"id", tool}, {"name", name}, {"input", input}});
    };
    const auto result = [&](int secondsAgo, const QString &tool, const QString &text, QJsonObject structured = {}) {
        QJsonObject extra{{"message", QJsonObject{{"role", "user"},
                                                  {"content", QJsonArray{QJsonObject{{"type", "tool_result"}, {"tool_use_id", tool}, {"content", text}}}}}}};
        if (!structured.isEmpty())
            extra["toolUseResult"] = structured;
        add("user", secondsAgo, extra);
    };
    add("user", 300, {{"message", QJsonObject{{"role", "user"}, {"content", "The login redirect loops after the session expires"}}}});
    assistant(296, {{"type", "text"}, {"text", "I'll find where the redirect after login is built."}});
    call(295, "toolu_demo_grep", "Grep", {{"pattern", "redirectTo"}, {"path", cwd + "/src"}});
    result(294, "toolu_demo_grep", "src/auth/redirect.ts\nsrc/auth/session.ts\nsrc/pages/login.tsx");
    call(290, "toolu_demo_read", "Read", {{"file_path", cwd + "/src/auth/redirect.ts"}});
    result(289, "toolu_demo_read", "     1\texport function nextUrl(req: Request) {\n     2\t  const target = req.query.redirectTo;\n     3\t  return target ?? \"/login\";\n     4\t}\n");
    assistant(285, {{"type", "text"}, {"text", "An expired session sends people back to `/login`, which sends them to the same redirect again. The target has to leave the login page out."}});
    call(280, "toolu_demo_edit", "Edit",
         {{"file_path", cwd + "/src/auth/redirect.ts"}, {"old_string", "  return target ?? \"/login\";"}, {"new_string", "  return target && target !== \"/login\" ? target : \"/\";"}});
    result(278, "toolu_demo_edit", "The file has been updated successfully.",
           {{"filePath", cwd + "/src/auth/redirect.ts"},
            {"structuredPatch", QJsonArray{QJsonObject{{"oldStart", 1}, {"oldLines", 4}, {"newStart", 1}, {"newLines", 4},
                                                       {"lines", QJsonArray{"export function nextUrl(req: Request) {", "  const target = req.query.redirectTo;",
                                                                            "-  return target ?? \"/login\";", "+  return target && target !== \"/login\" ? target : \"/\";", "}"}}}}}});
    call(270, "toolu_demo_bash", "Bash", {{"command", "pnpm test auth"}, {"description", "Run the auth tests"}});
    result(255, "toolu_demo_bash", "PASS src/auth/redirect.test.ts\nTests: 6 passed, 6 total");
    assistant(250, {{"type", "text"}, {"text", "The tests pass. I'll ask a subagent to check the other places that build a redirect."}});
    call(245, "toolu_demo_agent", "Agent",
         {{"description", "Find other redirect builders"}, {"subagent_type", "general-purpose"}, {"prompt", "List every place that builds a redirect URL"}});
    return lines;
}

struct DemoSession {
    QString id, cwd, branch, title, firstPrompt;
    int minutesAgo;
    // Open now: the process, its state and who started it. pid 0 = saved only.
    int pid;
    QString status, entrypoint;

    DemoSession(QString id_, QString cwd_, QString branch_, QString title_, QString firstPrompt_, int minutesAgo_,
                int pid_ = 0, QString status_ = {}, QString entrypoint_ = {})
        : id(std::move(id_)), cwd(std::move(cwd_)), branch(std::move(branch_)), title(std::move(title_)),
          firstPrompt(std::move(firstPrompt_)), minutesAgo(minutesAgo_), pid(pid_), status(std::move(status_)),
          entrypoint(std::move(entrypoint_)) {}
};

void writeFile(const QString &path, const QByteArray &contents) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile file(path);
    if (file.open(QIODevice::WriteOnly))
        file.write(contents);
}

} // namespace

namespace Demo {

ClaudeFolder seedClaudeSessions(const QString &root) {
    const ClaudeFolder folder{root + "/claude", root + "/proc"};
    const QString atlas = "/home/demo/projects/atlas";
    const QString lighthouse = "/home/demo/projects/lighthouse";
    const QList<DemoSession> sessions = {
        {"d0000001-0000-4000-8000-000000000001", atlas, "fix/login-redirect", "Fix the login redirect",
         "The login redirect loops after the session expires", 1, 9101, "busy", "cli"},
        {"d0000002-0000-4000-8000-000000000002", atlas + "/.claude/worktrees/migration", "migration-plan",
         "Review the migration plan", "Review the migration plan for the new database", 12, 9102, "waiting", "claude-desktop"},
        {"d0000003-0000-4000-8000-000000000003", atlas, "main", "Candeia chat", "Where does the retry live?", 55, 9103,
         "idle", "candeia"},
        {"d0000004-0000-4000-8000-000000000004", lighthouse, "main", "Draft the release notes",
         "Draft the release notes for 0.4", 3, 9104, "busy", "cli"},
        {"d0000005-0000-4000-8000-000000000005", atlas, "main", "Rename the sync module", "Rename the sync module to feed", 180},
        {"d0000006-0000-4000-8000-000000000006", atlas, "fix/login-redirect", {}, "Why does the cookie not survive a redirect?", 300},
        {"d0000007-0000-4000-8000-000000000007", lighthouse, "docs/changelog", "Changelog format", "Move the changelog to a table", 540},
        {"d0000008-0000-4000-8000-000000000008", "/home/demo/projects/notes-site", "main", "Fix the RSS feed",
         "The RSS feed lists drafts", 1800},
        {"d0000009-0000-4000-8000-000000000009", "/home/demo/projects/notes-site", "", {}, "Add a dark theme to the site", 3120},
        {"d000000a-0000-4000-8000-00000000000a", "/home/demo/dotfiles", "main", "Waybar module", "Write a waybar module for the VPN", 7200},
    };
    const QDateTime now = QDateTime::currentDateTimeUtc();
    for (const DemoSession &session : sessions) {
        const QDateTime modified = now.addSecs(-session.minutesAgo * 60);
        QByteArray lines;
        const auto line = [&](const QJsonObject &object) { lines += QJsonDocument(object).toJson(QJsonDocument::Compact) + "\n"; };
        line({{"type", "user"}, {"cwd", session.cwd}, {"gitBranch", session.branch.isEmpty() ? "HEAD" : session.branch},
              {"sessionId", session.id},
              {"message", QJsonObject{{"role", "user"}, {"content", session.firstPrompt}}}});
        if (!session.title.isEmpty())
            line({{"type", "custom-title"}, {"customTitle", session.title}});
        line({{"type", "last-prompt"}, {"lastPrompt", session.firstPrompt}});
        if (session.id.startsWith("d0000001")) {
            lines = demoConversation(session.id, session.cwd, now);
            lines += QJsonDocument(QJsonObject{{"type", "custom-title"}, {"customTitle", session.title}}).toJson(QJsonDocument::Compact) + "\n";
            lines += QJsonDocument(QJsonObject{{"type", "cost-state"}, {"sessionId", session.id}, {"totalCostUSD", 0.0842}}).toJson(QJsonDocument::Compact) + "\n";
        }
        const QString path = folder.dataDir + "/projects/" + demoSlug(session.cwd) + "/" + session.id + ".jsonl";
        writeFile(path, lines);
        QFile::setPermissions(path, QFile::ReadOwner | QFile::WriteOwner);
        QFile stamp(path);
        if (stamp.open(QIODevice::ReadWrite))
            stamp.setFileTime(modified, QFileDevice::FileModificationTime);
        if (session.pid == 0)
            continue;
        const QString start = QString::number(1000 + session.pid);
        writeFile(folder.dataDir + "/sessions/" + QString::number(session.pid) + ".json",
                  QJsonDocument(QJsonObject{{"pid", session.pid},
                                            {"sessionId", session.id},
                                            {"cwd", session.cwd},
                                            {"startedAt", double(now.toMSecsSinceEpoch() - 3600000)},
                                            {"procStart", start},
                                            {"kind", "interactive"},
                                            {"entrypoint", session.entrypoint},
                                            {"name", session.title},
                                            {"nameSource", "user"},
                                            {"status", session.status},
                                            {"updatedAt", double(modified.toMSecsSinceEpoch())}})
                      .toJson(QJsonDocument::Compact));
        writeFile(folder.procRoot + "/" + QString::number(session.pid) + "/stat",
                  QByteArray::number(session.pid) + " (claude) S 1 1 1 0 -1 4194560 100 0 0 0 1 1 0 0 20 0 1 0 "
                      + start.toUtf8() + " 123456 789\n");
    }
    // The made-up `.claude.json` of Claude Code: only atlas was ever trusted.
    writeFile(folder.dataDir + "/.claude.json",
              QJsonDocument(QJsonObject{{"projects", QJsonObject{{atlas, QJsonObject{{"hasTrustDialogAccepted", true}}},
                                                                 {lighthouse, QJsonObject{{"hasTrustDialogAccepted", false}}}}}})
                  .toJson(QJsonDocument::Compact));
    return folder;
}

void seedOpenFolder(ClaudeOpener &opener) {
    opener.setFolderProbe([](const QString &path) { return path.startsWith("/home/demo"); },
                          [](const QString &path) { return path.startsWith("/home/demo/projects"); });
}

void seedFolderLinks(FolderLinks &links, Session &session) {
    // Everything under /home/demo and the repositories of the made-up computer is a folder.
    links.setFolderProbe([](const QString &path) {
        return path.startsWith("/home/demo") || path.startsWith(QString(kReposRoot) + "/");
    });
    const auto make = [&links] {
        for (const char *name : {"timeline_project", "casa"}) {
            const QString project = QString(name) == "casa" ? "01DEMOPROJECT0000000000004" : "01DEMOPROJECT0000000000002";
            links.link(project, QString(kReposRoot) + "/" + name);
        }
    };
    if (!session.userId().isEmpty())
        make();
    else
        QObject::connect(&session, &Session::userChanged, &links, make, Qt::SingleShotConnection);
}

// The local chats of the demo are of timeline_project, on the made-up sessions above.
static Project demoLocalProject() {
    return demoProject("timeline_project");
}

bool scriptOpenScene(const QString &scene, ClaudeOpener &opener, FakeClaudeCode &code) {
    if (!scene.startsWith("open") && !scene.startsWith("worktree"))
        return false;
    if (scene == "open-confirm") {
        opener.openForProject(demoLocalProject(), "/home/demo/projects/lighthouse");
        opener.setName("Release notes for 0.4");
        opener.submit();
        return true;
    }
    opener.openForProject(demoLocalProject(), "/home/demo/projects/atlas");
    opener.setName("Fix the login redirect");
    opener.setUseWorktree(true);
    if (scene == "open-options")
        return true;
    // The repository's hook is running: the process says nothing; or it fails.
    code.setOnStart([scene](FakeClaudeProcess *process) {
        process->setAnswerControl(false);
        if (scene == "worktree-failed")
            QTimer::singleShot(400, process, [process] {
                process->emitStderr("Falha ao preparar a worktree 'fix-the-login-redirect'\n"
                                    "pnpm worktree:new: o servidor de dev nao subiu na porta 3012\n");
                process->finish(1);
            });
    });
    opener.submit();
    return true;
}

// Ticket 275: what a made-up session announces on `initialize` (commands, agents, models).
QJsonObject demoAnnouncement() {
    const auto command = [](const QString &name, const QString &description, const QString &ending, const QString &hint,
                            bool builtin = false) {
        QJsonObject out{{"name", name}, {"description", description + ending}, {"argumentHint", hint}, {"descriptionEnding", ending}};
        if (builtin)
            out.insert("builtin", true);
        return out;
    };
    const auto model = [](const QString &value, const QString &name, const QString &description) {
        return QJsonObject{{"value", value},
                           {"resolvedModel", "claude-" + value + "-5-5"},
                           {"displayName", name},
                           {"description", description},
                           {"supportsEffort", true},
                           {"supportedEffortLevels", QJsonArray{"low", "medium", "high", "xhigh", "max"}}};
    };
    return {{"commands",
             QJsonArray{command("migrate", "Plan and run a database migration", " (project)", "<migration name>"),
                        command("review-pr", "Review a pull request against the repository guide", " (project)", "[number]"),
                        command("release-notes", "Write the notes of the next release", " (user)", ""),
                        command("atlas:deploy", "Deploy the current branch to staging", "", "[environment]"),
                        command("clear", "Start a new session with empty context", "", "[name]", true),
                        command("compact", "Free up context by summarizing the conversation", "", "<instructions>", true),
                        command("context", "Show current context usage", "", "", true),
                        command("effort", "Set the model's effort level", "", "<low|medium|high|xhigh|max>", true),
                        command("model", "Set the AI model for this session", "", "<model>", true),
                        command("doctor", "Health-check the setup", "", "", true)}},
            {"agents", QJsonArray{QJsonObject{{"name", "Explore"}, {"description", "Fast read-only search of the code"}},
                                  QJsonObject{{"name", "Plan"}, {"description", "Designs an implementation plan"}}}},
            {"models", QJsonArray{model("default", "Default (recommended)", "Opus 5.5 · Best for everyday, complex tasks"),
                                  model("opus", "Opus 5.5", "For complex work and everyday tasks"),
                                  model("sonnet", "Sonnet 5.5", "Most efficient for simpler tasks"),
                                  model("haiku", "Haiku 5.5", "Fastest for quick answers")}}};
}

void openLocalChat(Chat &chat) {
    // Open in a terminal and working: followed, with a copy on offer.
    chat.openClaudeSession("d0000001-0000-4000-8000-000000000001", "Fix the login redirect", demoLocalProject());
}

void scriptClaudeScene(const QString &scene, Chat &chat, FakeClaudeCode &code) {
    if (scene == "continue") {
        openLocalChat(chat);
        return;
    }
    const auto delta = [](FakeClaudeProcess *process, const QString &text) {
        process->emitLine({{"type", "stream_event"},
                           {"event", QJsonObject{{"type", "content_block_delta"},
                                                 {"delta", QJsonObject{{"type", "text_delta"}, {"text", text}}}}}});
    };
    chat.openClaudeSession("d0000005-0000-4000-8000-000000000005", "Rename the sync module", demoLocalProject()); // saved
    // Ticket 274: the turn stops at a card the user has to answer.
    const auto askTool = [](FakeClaudeProcess *process, const QString &tool, const QJsonObject &input, const QJsonObject &extra) {
        process->emitLine({{"type", "assistant"},
                           {"message", QJsonObject{{"model", "claude-sonnet-5-5"},
                                                   {"content", QJsonArray{QJsonObject{{"type", "text"},
                                                                                    {"text", "I will make the change now."}},
                                                                          QJsonObject{{"type", "tool_use"}, {"id", "toolu_demo_ask"},
                                                                                      {"name", tool}, {"input", input}}}}}}});
        QJsonObject request{{"subtype", "can_use_tool"}, {"tool_name", tool}, {"input", input}, {"tool_use_id", "toolu_demo_ask"}};
        for (auto it = extra.begin(); it != extra.end(); ++it)
            request.insert(it.key(), it.value());
        process->askHost(request);
    };
    if (scene == "permission")
        code.setOnStart([askTool](FakeClaudeProcess *process) {
            QTimer::singleShot(250, process, [process, askTool] {
                askTool(process, "Edit",
                        {{"file_path", "/home/demo/projects/atlas/src/sync/index.ts"},
                         {"old_string", "export { SyncQueue } from \"./queue\";"},
                         {"new_string", "export { FeedQueue } from \"./queue\";"}},
                        {{"description", "index.ts"}});
            });
        });
    else if (scene == "question")
        code.setOnStart([askTool](FakeClaudeProcess *process) {
            QTimer::singleShot(250, process, [process, askTool] {
                const QJsonArray options{QJsonObject{{"label", "feed"}, {"description", "Short, matches the product name."}},
                                         QJsonObject{{"label", "inbox"}, {"description", "Describes what it holds."}},
                                         QJsonObject{{"label", "sync"}, {"description", "Keep the current name."}}};
                askTool(process, "AskUserQuestion",
                        {{"questions", QJsonArray{QJsonObject{{"question", "Which name should the module get?"}, {"header", "Name"},
                                                              {"options", options}, {"multiSelect", false}}}}},
                        {{"requires_user_interaction", true}});
            });
        });
    else if (scene == "plan")
        code.setOnStart([askTool](FakeClaudeProcess *process) {
            QTimer::singleShot(250, process, [process, askTool] {
                askTool(process, "ExitPlanMode",
                        {{"plan", "## Rename the sync module\n\n1. Move `src/sync` to `src/feed` with `git mv`.\n2. Update the imports "
                                  "in `src/app` and `tests/sync`.\n3. Run the tests and the type check.\n\nNothing outside `src` changes."},
                         {"planFilePath", "/home/demo/.claude/plans/rename-sync.md"}},
                        {{"requires_user_interaction", true}});
            });
        });
    if (scene == "plan")
        chat.setClaudePermissionMode("plan");
    if (scene == "mention") {
        chat.setDraft("Look at @sy");
        return;
    }
    if (scene == "images") {
        // Two made-up pictures, as if pasted and dropped.
        for (const QPair<QString, QColor> &picture : {QPair<QString, QColor>{"Screenshot 1.png", QColor("#3b82f6")},
                                                       QPair<QString, QColor>{"error-dialog.png", QColor("#ef4444")}}) {
            QImage image(640, 360, QImage::Format_RGB32);
            image.fill(picture.second);
            QByteArray bytes;
            QBuffer buffer(&bytes);
            buffer.open(QIODevice::WriteOnly);
            image.save(&buffer, "PNG");
            chat.attachImageBytes(bytes, picture.first);
        }
        chat.setDraft("Why does this dialog show up after the rename?");
        return;
    }
    if (scene == "commands" || scene == "models") {
        // The `/` list of the session (or its models), from what the made-up session announces.
        code.setOnStart([](FakeClaudeProcess *process) { process->setControlReply("initialize", demoAnnouncement()); });
        chat.setDraft(scene == "commands" ? "/" : "/model");
        if (scene == "models")
            QTimer::singleShot(400, &chat, [&chat] { chat.send(); });
        return;
    }
    if (scene == "missing")
        code.setSetup(ClaudeSetup::Missing);
    else if (scene == "streaming")
        code.setOnStart([delta](FakeClaudeProcess *process) {
            QTimer::singleShot(250, process, [process, delta] {
                delta(process, "I renamed the module to `feed` and I am updating the imports in `src/sync/`. ");
                delta(process, "So far the tests under `tests/sync` still pass, and the");
            });
        });
    else if (scene == "bypass")
        // The made-up CLI says it runs in the mode that skips every permission.
        code.setOnStart([](FakeClaudeProcess *process) {
            QTimer::singleShot(250, process, [process] {
                process->emitLine({{"type", "system"}, {"subtype", "status"}, {"status", QJsonValue::Null},
                                   {"permissionMode", "bypassPermissions"}});
            });
        });
    else if (scene == "error")
        code.setOnStart([](FakeClaudeProcess *process) {
            QTimer::singleShot(250, process, [process] {
                process->emitLine({{"type", "assistant"},
                                   {"error", "rate_limit"},
                                   {"is_api_error_message", true},
                                   {"message", QJsonObject{{"model", "<synthetic>"},
                                                           {"content", QJsonArray{QJsonObject{{"type", "text"},
                                                                                            {"text", "You've hit your limit · resets 2pm"}}}}}}});
                process->emitLine({{"type", "result"},
                                   {"subtype", "success"},
                                   {"is_error", true},
                                   {"terminal_reason", "api_error"},
                                   {"api_error_status", 429},
                                   {"result", "You've hit your limit · resets 2pm"},
                                   {"session_id", "d0000005-0000-4000-8000-000000000005"},
                                   {"total_cost_usd", 0}});
            });
        });
    chat.setDraft("Rename it to feed everywhere, and update the imports");
    chat.send();
    if (scene == "streaming")
        QTimer::singleShot(700, &chat, [&chat] {
            chat.setDraft("Then run the tests again");
            chat.send();
        });
}

} // namespace Demo

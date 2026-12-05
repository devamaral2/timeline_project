#include "demo.h"

#include <QJsonDocument>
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
  "title": "Resumo da semana de estudos", "project": {"id": "01DEMOPROJECT0000000000002", "name": "timeline_project", "personal": false},
  "situation": "reviewed", "turnId": "demo-turn-2",
  "turns": [
    {"id": "demo-turn-1", "route": "steps", "status": "completed", "text": "O que tenho na agenda de quinta?",
     "message": "Quinta-feira tem **dois blocos**: revisão de notas às 9h e um bloco livre à tarde.",
     "steps": [{"id": "s1", "agent": "query", "label": "Consultando a agenda", "status": "completed"}],
     "trace": {"route": "steps", "status": "done", "durationMs": 1800, "fields": [], "entries": []},
     "answeredBy": {"provider": "anthropic", "model": "claude-haiku-5-5", "hermes": false}},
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
     "answeredBy": {"provider": "anthropic", "model": "claude-haiku-5-5", "hermes": false}}
  ]
})json";

const char *const kRunning = R"json({
  "id": "01DEMOCHAT0000000000000002", "kind": "chat", "route": "model", "status": "running",
  "title": "Refatorar a fila de turnos", "project": {"id": "01DEMOPROJECT0000000000002", "name": "timeline_project", "personal": false},
  "turnId": "demo-turn-3", "model": {"provider": "anthropic", "model": "claude-opus-5-5", "effort": "high"},
  "turns": [
    {"id": "demo-turn-3", "route": "model", "status": "running", "text": "Refatore a fila de turnos para usar SQLite e mantenha os testes passando.",
     "progress": "Executando comando",
     "trace": {"route": "model", "status": "running", "fields": [],
       "entries": [{"id": "r1", "kind": "tool", "label": "Executou um comando", "source": "bash", "summary": "pnpm test", "status": "running"}]},
     "answeredBy": {"provider": "anthropic", "model": "claude-opus-5-5", "hermes": false}}
  ]
})json";

RequestDto parse(const char *json) {
    return RequestDto::fromJson(QJsonDocument::fromJson(json).object());
}

} // namespace

namespace Demo {

const char *const kUrl = "http://demo.candeia.invalid";

namespace {

// What the Project panel shows for the demo conversation's project.
void seedProject(FakeApiClient &api) {
    ProjectDetails details;
    details.project = {"01DEMOPROJECT0000000000002", "timeline_project", false};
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

// Made-up chat tasks, one or more in every drawer and a few runs in progress.
void seedChats(FakeApiClient &api) {
    api.setRequests({parse(kFinished), parse(kRunning)});
    ModelOptions options;
    options.providers = {{"anthropic", "Anthropic", "claude-haiku-5-5",
                          {{"claude-haiku-5-5", "Haiku 5.5"}, {"claude-sonnet-5-5", "Sonnet 5.5"}, {"claude-opus-5-5", "Opus 5.5"}}},
                         {"openai", "OpenAI", "gpt-6.2-sol", {{"gpt-6.2-sol", "GPT 6.2 Sol"}}}};
    options.efforts = {"low", "medium", "high", "max"};
    options.defaults = {"anthropic", "claude-haiku-5-5", "medium"};
    api.setModelOptions(options);
    api.setArtifactChoices({{"01DEMOARTIFACT00000000001", "Notas de estudo", "text"},
                            {"01DEMOARTIFACT00000000002", "Resumo da semana", "text"},
                            {"01DEMOARTIFACT00000000003", "Resumo do e-mail do banco", "email_summary"}});
}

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
    // The two artifacts the demo conversation points at (also what "@ Attach" lists).
    auto linked = [](const QString &id, const QString &name, const QString &body) {
        Artifact artifact;
        artifact.id = id;
        artifact.name = name;
        artifact.type = "text";
        artifact.body = body;
        artifact.projectName = "timeline_project";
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
    api.setProjects({
        {"01DEMOPROJECT0000000000001", "diario", true},
        {"01DEMOPROJECT0000000000002", "timeline_project", false},
        {"01DEMOPROJECT0000000000003", "omarchy-notes", false},
        {"01DEMOPROJECT0000000000004", "casa", false},
    });
    seedChats(api);
    seedProject(api);
    seedTasks(api);
    seedAgenda(api);
    seedArtifacts(api);
    store.put({"demo-access", "demo-refresh", user.userId, user.email, user.name, api.baseUrl()});
}


const char *const kReposRoot = "/demo/projects";
const char *const kConversationId = "01DEMOCONVERSATION00000001";
const char *const kConversationProject = "timeline_project";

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

void seedRunner(FakeLocalRunner &runner) {
    const QString root = kReposRoot;
    for (const char *project : {"timeline_project", "omarchy-notes", "casa"}) {
        const QString repo = root + "/" + project;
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

void openConversations(Workspace &workspace, Chat &chat) {
    workspace.openConversation(kRunningId, "Refatorar a fila de turnos");
    workspace.openConversation(kFinishedId, "Resumo da semana de estudos");
    chat.toggleTrace("demo-turn-2");
}

} // namespace Demo

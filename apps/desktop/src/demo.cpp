#include "demo.h"

#include <QJsonDocument>

namespace {

const char *const kFinishedId = "01DEMOCHAT0000000000000001";
const char *const kRunningId = "01DEMOCHAT0000000000000002";

// Two made-up conversations in the server's own JSON: a finished one with a
// trace, steps and an artifact, and one still running.
const char *const kFinished = R"json({
  "id": "01DEMOCHAT0000000000000001", "kind": "chat", "route": "steps", "status": "completed",
  "title": "Resumo da semana de estudos", "project": {"id": "01DEMOPROJECT0000000000003", "name": "omarchy-notes", "personal": false},
  "situation": "reviewed", "turnId": "demo-turn-2",
  "turns": [
    {"id": "demo-turn-1", "route": "steps", "status": "completed", "text": "O que tenho na agenda de quinta?",
     "message": "Quinta-feira tem **dois blocos**: revisão de notas às 9h e um bloco livre à tarde.",
     "steps": [{"id": "s1", "agent": "query", "label": "Consultando a agenda", "status": "completed"}],
     "trace": {"route": "steps", "status": "done", "durationMs": 1800, "fields": [], "entries": []},
     "answeredBy": {"provider": "anthropic", "model": "claude-haiku-5-5", "hermes": false}},
    {"id": "demo-turn-2", "route": "steps", "status": "completed",
     "text": "@Notas de estudo (artefato:01DEMOARTIFACT00000000001)
Resuma o que estudei esta semana e guarde num artefato.",
     "message": "Pronto. Resumi a semana em **três tópicos**:

1. **Qt Quick**: delegates, modelos em C++ e `TextEdit` para entrada de várias linhas.
2. **Rede**: autenticação por token e atualização periódica.
3. **Tema**: cores derivadas da paleta do Omarchy.

Salvei o resumo no artefato abaixo e rodei um comando para conferir o preview em `https://demo.braid.local:8443`.",
     "steps": [{"id": "s2", "agent": "query", "label": "Lendo as notas", "status": "completed"},
               {"id": "s3", "agent": "writer", "label": "Escrevendo o resumo", "status": "completed"}],
     "entities": [{"kind": "artifact", "id": "01DEMOARTIFACT00000000002", "name": "Resumo da semana", "artifactType": "text", "operation": "create", "linkedTo": []}],
     "trace": {"route": "steps", "status": "done", "durationMs": 2200, "fields": [{"label": "Tokens de entrada", "value": "12.345"}],
       "entries": [
         {"id": "e1", "kind": "routing", "label": "Escolheu o agente", "source": "router", "summary": "notas e escrita", "status": "done", "durationMs": 120},
         {"id": "e2", "kind": "tool", "label": "Leu um arquivo", "source": "read", "summary": "notas/semana-49.md", "status": "done", "durationMs": 80},
         {"id": "e3", "kind": "tool", "label": "Executou um comando", "source": "bash", "summary": "curl -sI https://demo.braid.local:8443", "status": "done", "durationMs": 340},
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
    seedTasks(api);
    store.put({"demo-access", "demo-refresh", user.userId, user.email, user.name, api.baseUrl()});
}

void openConversations(Workspace &workspace, Chat &chat) {
    workspace.openConversation(kRunningId, "Refatorar a fila de turnos");
    workspace.openConversation(kFinishedId, "Resumo da semana de estudos");
    chat.toggleTrace("demo-turn-2");
}

} // namespace Demo

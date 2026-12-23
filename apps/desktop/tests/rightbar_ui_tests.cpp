#include <functional>

#include <QAccessible>
#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

// A finished model conversation with an artifact, a finished and a running
// subagent, and token usage: 12.345 + 80.000 of 200.000 is 46 %.
const QByteArray kConversation = R"json({
  "id": "01CHAT", "kind": "chat", "route": "model", "status": "completed", "title": "Planejar",
  "project": {"id": "01PROJ", "name": "timeline_project", "personal": false}, "turnId": "t1",
  "turns": [{
    "id": "t1", "route": "model", "status": "completed", "text": "pesquise", "message": "feito",
    "entities": [{"kind": "artifact", "id": "01ART", "name": "Resumo da semana", "artifactType": "text", "operation": "create"},
                 {"kind": "artifact", "id": "01ART2", "name": "Plano", "artifactType": "news", "operation": "create"}],
    "trace": {"status": "done", "fields": [{"label": "Tokens de entrada", "value": "12.345"}, {"label": "Tokens lidos do cache", "value": "80.000"}, {"label": "Tokens de saída", "value": "1.500"}],
      "entries": [{"id": "e2", "kind": "agent", "label": "Subagente", "source": "qwen-3", "summary": "Procurar o changelog", "status": "done", "durationMs": 4200},
                  {"id": "e3", "kind": "agent", "label": "Subagente", "source": "qwen-3", "summary": "Ler os testes", "status": "running"}]},
    "answeredBy": {"provider": "anthropic", "model": "claude-opus-5-5"}
  }]
})json";

const QByteArray kOther = R"json({
  "id": "01OTHER", "kind": "chat", "route": "steps", "status": "completed", "title": "Outra",
  "project": {"id": "01PROJ2", "name": "casa", "personal": false}, "turnId": "t9",
  "turns": [{"id": "t9", "route": "steps", "status": "completed", "text": "oi", "trace": {"status": "done", "fields": [], "entries": []}}]
})json";

Artifact artifactOf(const QString &id, const QString &name, const QString &body) {
    Artifact artifact;
    artifact.id = id;
    artifact.name = name;
    artifact.type = "text";
    artifact.body = body;
    artifact.projectName = "timeline_project";
    return artifact;
}

// A git that knows one repository, /repos/proj, on feat/panel with four commits.
ProcessResult gitOf(const QString &, const QStringList &args, const QString &) {
    ProcessResult result;
    if (args.size() < 3 || args[0] != "-C")
        return result;
    result.exitCode = 0;
    if (args[2] == "worktree")
        result.out = "worktree /repos/proj\nHEAD 0123456789abcdef0123456789abcdef01234567\nbranch refs/heads/feat/panel\n\n";
    else if (args[2] == "rev-list")
        result.out = "4\n";
    else if (args[2] == "rev-parse")
        result.exitCode = 0;
    return result;
}

QString digits(const QString &text) {
    QString only;
    for (const QChar ch : text)
        if (ch.isDigit())
            only += ch;
    return only;
}

QString accessibleName(QQuickItem *item) {
    QAccessibleInterface *interface = QAccessible::queryAccessibleInterface(item);
    return interface ? interface->text(QAccessible::Name) : QString();
}

} // namespace

// The right bar and its four panels in the real window, against the fake server.
class RightBarUiTests : public QObject {
    Q_OBJECT

    static bool open(Harness &h, bool withConversation = true) {
        h.api.setRequests({RequestDto::fromJson(QJsonDocument::fromJson(kConversation).object()),
                           RequestDto::fromJson(QJsonDocument::fromJson(kOther).object())});
        h.api.setArtifacts({artifactOf("01ART", "Resumo da semana", "# Título do resumo\n\nCorpo com **destaque** e uma lista:\n\n- um\n- dois"),
                            artifactOf("01ART2", "Plano", "outro texto")});
        ProjectDetails details;
        details.project = {"01PROJ", "timeline_project", false};
        details.description = "O app do dia a dia";
        details.tasksTotal = 12;
        TaskItem task;
        task.id = "01T";
        task.name = "Migrar o banco";
        task.kind = "chat";
        details.tasks << task;
        details.artifactsTotal = 3;
        details.artifacts << artifactOf("01ART", "Resumo da semana", {});
        h.api.setProjectDetails(details);
        h.chat.setPollInterval(20);
        if (!h.load() || !h.signIn())
            return false;
        if (withConversation) {
            h.workspace.openConversation("01CHAT", "Planejar");
            if (!QTest::qWaitFor([&] { return h.inspector.hasConversation() && h.inspector.contextPercent() >= 0; }, 5000))
                return false;
        }
        if (!QTest::qWaitFor([&] { return h.shown("rightBarItem-project"); }, 5000))
            return false;
        QTest::qWait(80);
        return true;
    }

    static QString text(Harness &h, const QString &name) { return h.find(name)->property("text").toString(); }

    static void clickRow(Harness &h, const QString &tool) {
        QQuickItem *row = h.find("rightBarItem-" + tool);
        QVERIFY(row);
        h.click(row);
        QTest::qWait(80);
    }

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void thereAreFiveGroupsSplitByFourOnePixelLinesInBothWidths() {
        Harness h;
        QVERIFY(open(h));
        for (bool folded : {false, true}) {
            h.workspace.setRightBarCollapsed(folded);
            QTRY_COMPARE(h.find("rightBar")->width(), folded ? 44.0 : 178.0);
            QTest::qWait(80);
            for (int group = 1; group <= 5; ++group)
                QVERIFY2(h.shown(QString("rightBarGroup-%1").arg(group)), qPrintable(QString::number(group)));
            for (int line = 1; line <= 4; ++line) {
                const QString name = QString("rightBarDivider-%1").arg(line);
                QVERIFY2(h.shown(name), qPrintable(name));
                QCOMPARE(h.find(name)->height(), 1.0);
            }
            for (const char *tool : {"project", "worktree", "commits", "files", "artifacts", "browser", "terminal",
                                     "subagents", "context"})
                QVERIFY2(h.shown(QString("rightBarItem-") + tool), tool);
        }
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void expandedRowsHaveLabelsAndFoldedRowsAreIconsWithTheLabelInTheTooltip() {
        Harness h;
        QVERIFY(open(h));
        QVERIFY(h.shown("rightBarItem-files-label"));
        QVERIFY(h.shown("rightBarItem-subagents-label"));
        h.workspace.setRightBarCollapsed(true);
        QTRY_COMPARE(h.find("rightBar")->width(), 44.0);
        QTest::qWait(80);
        for (const char *tool : {"project", "worktree", "commits", "files", "artifacts", "browser", "terminal", "subagents", "context"})
            QVERIFY2(!h.shown(QString("rightBarItem-") + tool + "-label"), tool);
        QCOMPARE(h.find("rightBarItem-files")->width(), 30.0);
        QCOMPARE(h.find("rightBarItem-files")->height(), 30.0);
        // The tooltip text is the row's accessible name.
        QCOMPARE(accessibleName(h.find("rightBarItem-artifacts")), QString("2 artifacts (Alt+2)"));
        QCOMPARE(accessibleName(h.find("rightBarItem-context")), QString("≈46% of context"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theToggleButtonAndTheRightBracketFoldAndUnfoldTheBar() {
        Harness h;
        QVERIFY(open(h));
        h.click(h.find("rightBarToggle"));
        QVERIFY(h.workspace.rightBarCollapsed());
        QTRY_COMPARE(h.find("rightBar")->width(), 44.0);
        h.type("]");
        QVERIFY(!h.workspace.rightBarCollapsed());
        QTRY_COMPARE(h.find("rightBar")->width(), 178.0);
        h.type("]");
        QVERIFY(h.workspace.rightBarCollapsed());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aRightBracketTypedInTheComposerIsTextAndDoesNotFoldTheBar() {
        Harness h;
        QVERIFY(open(h));
        h.click(h.find("composerInput"));
        QTRY_VERIFY(h.find("composerInput")->hasActiveFocus());
        h.type("a]b");
        QVERIFY(!h.workspace.rightBarCollapsed());
        QVERIFY2(h.chat.draft().contains("]"), qPrintable(h.chat.draft()));
        QCOMPARE(h.chat.draft(), QString("a]b"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aReadOnlyArtifactBodyDoesNotCountAsTyping() {
        Harness h;
        QVERIFY(open(h));
        h.workspace.openArtifact("01ART");
        QTRY_VERIFY(h.shown("artifactBody"));
        h.click(h.find("artifactBody"));
        h.type("]");
        QVERIFY(h.workspace.rightBarCollapsed());
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theRowsSayWhatTheConversationHasAndNeverShowTokens() {
        Harness h;
        QVERIFY(open(h));
        QCOMPARE(text(h, "rightBarItem-project-label"), QString("timeline_project"));
        QCOMPARE(text(h, "rightBarItem-artifacts-label"), QString("2 artifacts"));
        QCOMPARE(text(h, "rightBarItem-subagents-label"), QString("2 subagents"));
        QCOMPARE(text(h, "rightBarItem-context-label"), QString("≈46% of context"));
        QVERIFY(!text(h, "rightBarItem-context-label").contains("k/"));
        QVERIFY(!text(h, "rightBarItem-context-label").contains("200"));
        // A subagent is running, so its dot breathes; a worktree that is not
        // starting has none.
        QVERIFY(h.shown("rightBarItem-subagents-pulse"));
        QVERIFY(!h.shown("rightBarItem-worktree-pulse"));
        // Another conversation: its own numbers.
        h.workspace.openConversation("01OTHER", "Outra");
        QTRY_COMPARE(text(h, "rightBarItem-project-label"), QString("casa"));
        QCOMPARE(text(h, "rightBarItem-artifacts-label"), QString("0 artifacts"));
        QCOMPARE(text(h, "rightBarItem-subagents-label"), QString("0 subagents"));
        QCOMPARE(text(h, "rightBarItem-context-label"), QString("context"));
        QVERIFY(!h.shown("rightBarItem-subagents-pulse"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theProjectPanelMovesTheConversationToTheProjectThatIsPicked() {
        Harness h;
        h.api.setProjects({{"01DIARIO", "diario", true}, {"01PROJ", "timeline_project", false}, {"01PROJ2", "casa", false}});
        QVERIFY(open(h));
        h.workspace.openTool("project");
        QTRY_VERIFY(h.shown("projectPanel"));
        QTRY_COMPARE(h.inspector.projects().size(), 3);
        QVERIFY(!h.shown("projectPicker"));
        QTRY_VERIFY(h.shown("projectChange") && h.find("projectChange")->width() > 0); // laid out
        // A click that lands while the panel is still being placed can miss: ask again until the list is open.
        for (int attempt = 0; attempt < 5 && !h.find("projectPanel")->property("picking").toBool(); ++attempt) {
            h.click(h.find("projectChange"));
            QTest::qWait(100);
        }
        QTRY_VERIFY(h.shown("projectPicker"));
        QVERIFY(h.shown("projectPick-01DIARIO"));
        QVERIFY(h.shown("projectPick-01PROJ2"));
        QVERIFY(!h.shown("projectPick-01PROJ")); // already there
        QTRY_VERIFY(h.find("projectPick-01PROJ2")->width() > 0); // laid out
        h.click(h.find("projectPick-01PROJ2"));
        QTRY_COMPARE(text(h, "rightBarItem-project-label"), QString("casa"));
        QTRY_COMPARE(h.workspace.activeProjectName(), QString("casa"));
        QTRY_VERIFY(!h.shown("projectPicker")); // the list closes by itself
        QCOMPARE(h.chat.tabs().first().toMap().value("projectName").toString(), QString("casa"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void aRefusedMoveShowsTheServersMessageInThePanel() {
        Harness h;
        h.api.setProjects({{"01PROJ", "timeline_project", false}, {"01PROJ2", "casa", false}});
        QVERIFY(open(h));
        h.workspace.openTool("project");
        QTRY_COMPARE(h.inspector.projects().size(), 2);
        h.inspector.moveToProject("01NOWHERE");
        QTRY_VERIFY(h.shown("projectMoveMessage"));
        QCOMPARE(text(h, "projectMoveMessage"), QString("No project matches that name."));
        QCOMPARE(text(h, "rightBarItem-project-label"), QString("timeline_project"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void withNoConversationTheRowsAreQuietPlaceholders() {
        Harness h;
        QVERIFY(open(h, false));
        QCOMPARE(text(h, "rightBarItem-project-label"), QString("No conversation"));
        QCOMPARE(text(h, "rightBarItem-worktree-label"), QString("worktree"));
        QCOMPARE(text(h, "rightBarItem-commits-label"), QString("commits"));
        QCOMPARE(text(h, "rightBarItem-artifacts-label"), QString("artifacts"));
        QCOMPARE(text(h, "rightBarItem-subagents-label"), QString("subagents"));
        QCOMPARE(text(h, "rightBarItem-context-label"), QString("context"));
        QVERIFY(!h.shown("rightBarItem-subagents-pulse"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theWorktreeAndCommitRowsFollowTheWorktree() {
        Harness h;
        h.runner.setDir("/repos/proj", {});
        h.runner.setExists("/repos/proj/.git");
        h.runner.setHandler(gitOf);
        h.runner.setFile("/repos/proj/.agents/runtime/dev.pid", "77\n");
        h.runner.setExists("/proc/77"); // servers alive, preview not answering: starting
        QVERIFY(open(h, false));
        h.workspace.setActiveConversation("c1", "proj", false);
        QTRY_COMPARE(text(h, "rightBarItem-worktree-label"), QString("feat/panel"));
        // A branch worktree counts what is ahead of the base branch, and says so.
        QTRY_COMPARE(text(h, "rightBarItem-commits-label"), QString("4 commits ahead"));
        QCOMPARE(accessibleName(h.find("rightBarItem-commits")), QString("Commits not yet in origin/main"));
        QTRY_VERIFY(h.shown("rightBarItem-worktree-pulse"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void withNoBaseBranchTheCommitRowCountsTheLastTwoWeeks() {
        Harness h;
        h.runner.setDir("/repos/proj", {});
        h.runner.setExists("/repos/proj/.git");
        h.runner.setHandler([](const QString &program, const QStringList &args, const QString &dir) {
            ProcessResult result = gitOf(program, args, dir);
            if (args.size() > 2 && args[2] == "rev-parse")
                result.exitCode = 1; // neither origin/main nor main exists
            return result;
        });
        QVERIFY(open(h, false));
        h.workspace.setActiveConversation("c1", "proj", false);
        QTRY_COMPARE(text(h, "rightBarItem-commits-label"), QString("4 commits · 14d"));
        QCOMPARE(accessibleName(h.find("rightBarItem-commits")), QString("Commits of the last 14 days"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void clickingARowOpensItsPanelAndClickingItAgainOrEscapeClosesIt_data() {
        QTest::addColumn<QString>("tool");
        QTest::addColumn<QString>("panel");
        QTest::addColumn<bool>("folded");
        QTest::newRow("project") << "project" << "projectPanel" << false;
        QTest::newRow("artifacts") << "artifacts" << "artifactsPanel" << false;
        QTest::newRow("subagents") << "subagents" << "subagentsPanel" << false;
        QTest::newRow("context") << "context" << "contextPanel" << false;
        QTest::newRow("project folded") << "project" << "projectPanel" << true;
        QTest::newRow("context folded") << "context" << "contextPanel" << true;
    }
    void clickingARowOpensItsPanelAndClickingItAgainOrEscapeClosesIt() {
        QFETCH(QString, tool);
        QFETCH(QString, panel);
        QFETCH(bool, folded);
        Harness h;
        QVERIFY(open(h));
        h.workspace.setRightBarCollapsed(folded);
        QTest::qWait(100);
        QQuickItem *row = h.find("rightBarItem-" + tool);
        QVERIFY(!h.shown(panel));
        clickRow(h, tool);
        QCOMPARE(h.workspace.drawerTool(), tool);
        QTRY_VERIFY(h.shown(panel));
        // The active row is the highlighted one.
        QCOMPARE(row->property("color").value<QColor>(), h.theme.brandSoft());
        QVERIFY(h.find("rightBarItem-files")->property("color").value<QColor>() != h.theme.brandSoft());
        clickRow(h, tool);
        QCOMPARE(h.workspace.drawerTool(), QString());
        QTRY_VERIFY(!h.shown(panel));
        // Open again, and Esc closes.
        clickRow(h, tool);
        QTRY_VERIFY(h.shown(panel));
        h.key(Qt::Key_Escape);
        QCOMPARE(h.workspace.drawerTool(), QString());
        QTRY_VERIFY(!h.shown(panel));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void anotherRowReplacesThePanel() {
        Harness h;
        QVERIFY(open(h));
        clickRow(h, "project");
        QTRY_VERIFY(h.shown("projectPanel"));
        clickRow(h, "subagents");
        QTRY_VERIFY(h.shown("subagentsPanel"));
        QVERIFY(!h.shown("projectPanel"));
    }

    void aNewChatShowsItsProjectMarkBeforeTheFirstMessage() {
        Harness h;
        QVERIFY(open(h, false));
        Project project{"01PROJ", "timeline_project", false};
        project.glyph = "leaf";
        project.hue = 142;
        h.chat.openNewChat(project);
        clickRow(h, "project");
        QTRY_VERIFY(h.shown("projectPanel"));
        QTRY_COMPARE(h.find("projectHeader")->property("glyph").toString(), QString("leaf"));
        QCOMPARE(h.find("projectHeader")->property("hue").toInt(), 142);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theMarkFollowsTheProjectDetailsReadAfterTheConversation() {
        Harness h;
        QVERIFY(open(h, false));
        // A running conversation, so that it keeps being read, carrying the project's older mark.
        QJsonObject conversation = QJsonDocument::fromJson(kConversation).object();
        conversation["status"] = "running";
        QJsonObject project = conversation["project"].toObject();
        project["glyph"] = "leaf";
        project["hue"] = 142;
        conversation["project"] = project;
        h.api.setRequests({RequestDto::fromJson(conversation)});
        h.workspace.openConversation("01CHAT", "Planejar");
        QTRY_COMPARE(h.inspector.projectGlyph(), QString("leaf"));
        QTRY_COMPARE(h.inspector.artifactsCount(), 2);
        // The mark changed on another platform: only the project, read again, knows it.
        ProjectDetails details;
        details.project = {"01PROJ", "timeline_project", false};
        details.project.glyph = "rocket";
        details.project.hue = 288;
        h.api.setProjectDetails(details);
        clickRow(h, "project");
        QTRY_COMPARE(h.find("projectHeader")->property("glyph").toString(), QString("rocket"));
        QCOMPARE(h.find("projectHeader")->property("hue").toInt(), 288);
        // The conversation is read again, changed but with the older mark, which does not come back.
        QJsonArray turns = conversation["turns"].toArray();
        QJsonObject turn = turns[0].toObject();
        QJsonArray entities = turn["entities"].toArray();
        entities.append(QJsonObject{{"kind", "artifact"}, {"id", "01ART3"}, {"name", "Notas"},
                                    {"artifactType", "text"}, {"operation", "create"}});
        turn["entities"] = entities;
        turns[0] = turn;
        conversation["turns"] = turns;
        h.api.setRequests({RequestDto::fromJson(conversation)});
        QTRY_COMPARE(h.inspector.artifactsCount(), 3);
        QCOMPARE(h.inspector.projectGlyph(), QString("rocket"));
        QCOMPARE(h.inspector.projectHue(), 288);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theProjectPanelShowsTheProjectItsDescriptionTasksAndArtifacts() {
        Harness h;
        QVERIFY(open(h));
        clickRow(h, "project");
        QTRY_VERIFY(h.shown("projectDescription"));
        QCOMPARE(text(h, "projectDescription"), QString("O app do dia a dia"));
        QCOMPARE(text(h, "projectTasksTotal"), QString("12"));
        QCOMPARE(text(h, "projectArtifactsTotal"), QString("3"));
        QVERIFY(h.shown("projectTask-01T"));
        QVERIFY(h.shown("projectArtifact-01ART"));
        // A chat task opens its tab.
        QSignalSpy conversation(&h.workspace, &Workspace::conversationRequested);
        h.click(h.find("projectTask-01T"));
        QCOMPARE(conversation.count(), 1);
        QCOMPARE(conversation.first().first().toString(), QString("01T"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void anArtifactOfTheProjectOpensInTheArtifactsPanel() {
        Harness h;
        QVERIFY(open(h));
        clickRow(h, "project");
        QTRY_VERIFY(h.shown("projectArtifact-01ART"));
        h.click(h.find("projectArtifact-01ART"));
        QCOMPARE(h.workspace.drawerTool(), QString("artifacts"));
        QTRY_VERIFY(h.shown("artifactBody"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theProjectPanelSaysWhenItCouldNotReadTheProjectAndRetries() {
        Harness h;
        QVERIFY(open(h));
        h.api.failNext("projectDetails", {ApiError::Unavailable, 503, 0, {}});
        clickRow(h, "project");
        QTRY_VERIFY(h.shown("projectFailed"));
        h.click(h.find("projectRetry"));
        QTRY_VERIFY(h.shown("projectDescription"));
        QVERIFY(!h.shown("projectFailed"));
    }

    void theProjectPanelAsksToOpenAConversationWhenThereIsNone() {
        Harness h;
        QVERIFY(open(h, false));
        clickRow(h, "project");
        QTRY_VERIFY(h.shown("projectEmpty"));
    }

    void theArtifactsPanelListsTheConversationsArtifactsAndReadsTheFirst() {
        Harness h;
        QVERIFY(open(h));
        clickRow(h, "artifacts");
        QTRY_VERIFY(h.shown("artifactsPanelRow-01ART"));
        QVERIFY(h.shown("artifactsPanelRow-01ART2"));
        QCOMPARE(text(h, "artifactsPanelCount"), QString("2"));
        // With nothing chosen the first one is shown, formatted from markdown.
        QTRY_VERIFY(h.shown("artifactBody"));
        QCOMPARE(text(h, "artifactReaderTitle"), QString("Resumo da semana"));
        QVERIFY(h.find("artifactBody")->property("textFormat").toInt() == Qt::MarkdownText);
        QVERIFY(h.find("artifactBody")->property("text").toString().contains("**destaque**"));
        // Choosing the other one reads that one.
        h.click(h.find("artifactsPanelRow-01ART2"));
        QTRY_COMPARE(text(h, "artifactReaderTitle"), QString("Plano"));
        QCOMPARE(text(h, "artifactBody"), QString("outro texto"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void anArtifactOpenedFromTheLeftBarOrAChatReferenceOpensThePanelOnIt() {
        Harness h;
        QVERIFY(open(h));
        QVERIFY(!h.shown("artifactsPanel"));
        h.workspace.openArtifact("01ART2");
        QCOMPARE(h.workspace.drawerTool(), QString("artifacts"));
        QTRY_VERIFY(h.shown("artifactBody"));
        QTRY_COMPARE(text(h, "artifactReaderTitle"), QString("Plano"));
        // Asking for another while it is open replaces it.
        h.workspace.openArtifact("01ART");
        QTRY_COMPARE(text(h, "artifactReaderTitle"), QString("Resumo da semana"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void anArtifactWithoutTextSaysSo() {
        Harness h;
        QVERIFY(open(h));
        Artifact meal = artifactOf("01MEAL", "Almoco", {});
        meal.type = "food";
        h.api.setArtifacts({meal});
        h.workspace.openArtifact("01MEAL");
        QTRY_VERIFY(h.shown("artifactNoText"));
        QVERIFY(!h.shown("artifactBody"));
    }

    // One of each block (ADR 0074), a group inside a section, and a block of a newer server.
    void theScreenTheServerBuiltIsDrawnInBlocks() {
        Harness h;
        QVERIFY(open(h));
        const QByteArray json = R"json({"id": "01VIEW", "name": "Escalada no Cipó", "type": "custom", "data": {}, "view": {
          "version": 1, "spacing": "loose", "hue": 28, "blocks": [
            {"type": "group", "children": [
              {"type": "title", "size": "md", "text": "Domingo, 20 de dezembro"},
              {"type": "figures", "size": "md", "main": {"label": "Altura escalada", "amount": [{"value": "45", "unit": "m"}]},
               "side": {"label": "Duração", "amount": [{"value": "2", "unit": "h"}, {"value": "30", "unit": "min"}]}},
              {"type": "stats", "items": [{"value": "2", "label": "Vias"}, {"value": "4", "label": "Tentativas", "hint": "+1", "tone": "good"}]}]},
            {"type": "section", "style": "rule", "title": "Como foi", "children": [
              {"type": "group", "children": [{"type": "scale", "max": 10, "items": [{"label": "Esforço", "value": "7", "amount": 7}]}]}]},
            {"type": "section", "style": "list", "title": "Vias", "count": 1, "children": [
              {"type": "rows", "size": "md", "items": [{"title": "Heróis da Resistência", "note": "7a", "amount": [{"value": "25", "unit": "m"}]}]}]},
            {"type": "progress", "label": "Meta do mês", "value": "37%", "percent": 37, "color": "type"},
            {"type": "parts", "layout": "rows", "bar": "thin", "items": [{"label": "Profundo", "weight": 48, "color": "sleep", "amount": [{"value": "48", "unit": "min"}], "share": "24%"}]},
            {"type": "facts", "items": [{"label": "Local", "value": "Serra do Cipó"}]},
            {"type": "pairs", "items": [{"label": "Macarrão", "value": "300 g"}]},
            {"type": "steps", "items": ["Cozinhe.", "Sirva."]},
            {"type": "table", "columns": [{"label": "Km"}, {"label": "Ritmo", "strong": true}], "rows": [{"cells": ["1", "5′00″"]}, {"cells": ["2", null]}]},
            {"type": "ranges", "items": [{"label": "Cadência", "value": "170", "min": "160", "max": "180", "position": 50}]},
            {"type": "route", "width": 100, "height": 50, "points": [[0, 0], [100, 50]]},
            {"type": "bars", "items": [{"label": "Seg", "value": 3, "text": "3 km"}, {"label": "Ter", "value": 5, "text": "5 km"}]},
            {"type": "line", "items": [{"label": "01/12", "value": 72, "text": "72 kg"}, {"label": "08/12", "value": 71, "text": "71 kg"}]},
            {"type": "text", "style": "body", "text": "Pedra seca."},
            {"type": "status", "tone": "error", "text": "Não deu para calcular."},
            {"type": "holograma", "say": "Um bloco mais novo"}]}})json";
        h.api.setArtifacts({Artifact::fromJson(QJsonDocument::fromJson(json).object())});
        h.workspace.openArtifact("01VIEW");
        QTRY_VERIFY(h.shown("artifactBlocks"));
        QVERIFY(!h.shown("artifactNoText"));
        QStringList texts;
        // What has no text of its own: the fill of the progress bar and the box a route keeps its shape in.
        bool progress = false, route = false;
        std::function<void(QQuickItem *)> read = [&](QQuickItem *item) {
            if (item->isVisible()) {
                progress = progress || item->property("percent").toDouble() == 37;
                route = route || (item->property("boxWidth").toDouble() == 100 && item->property("boxHeight").toDouble() == 50);
            }
            if (item->isVisible() && item->property("text").isValid())
                texts << item->property("text").toString();
            for (QQuickItem *child : item->childItems())
                read(child);
        };
        read(h.find("artifactBlocks"));
        for (const QString &expected : {"Domingo, 20 de dezembro", "45", "2 h 30 min", "Tentativas", "Esforço", "Heróis da Resistência", "25 m", "48 min  24%",
                                        "Serra do Cipó", "Meta do mês", "37%", "300 g", "Sirva.", "5′00″", "—", "170", "5 km", "71 kg", "Pedra seca.", "Não deu para calcular.", "Um bloco mais novo"})
            QVERIFY2(texts.contains(expected), qPrintable(expected + " | " + texts.join(" / ")));
        QVERIFY2(progress, "the progress bar");
        QVERIFY2(route, "the route");
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void anArtifactTheServerDoesNotHaveSaysSo() {
        Harness h;
        QVERIFY(open(h));
        h.workspace.openArtifact("01GONE");
        QTRY_VERIFY(h.shown("artifactFailed"));
        QVERIFY(!h.shown("artifactContent"));
    }

    void plusAtSignAttachesTheArtifactToTheComposer() {
        Harness h;
        QVERIFY(open(h));
        QSignalSpy attach(&h.workspace, &Workspace::attachRequested);
        clickRow(h, "artifacts");
        QTRY_VERIFY(h.shown("artifactAttach"));
        h.click(h.find("artifactAttach"));
        QCOMPARE(attach.count(), 1);
        QCOMPARE(attach.first().at(0).toString(), QString("01ART"));
        QCOMPARE(attach.first().at(1).toString(), QString("Resumo da semana"));
        // The composer took the chip.
        QTRY_COMPARE(h.chat.chips().size(), 1);
        // The row's own button attaches that artifact, and does not select it.
        h.click(h.find("artifactsPanelAttach-01ART2"));
        QCOMPARE(attach.count(), 2);
        QCOMPARE(attach.last().at(0).toString(), QString("01ART2"));
        QCOMPARE(h.inspector.selectedArtifactId(), QString("01ART"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theSubagentsPanelListsThemWithTheRunningOneBreathing() {
        Harness h;
        QVERIFY(open(h));
        clickRow(h, "subagents");
        QTRY_VERIFY(h.shown("subagentsTotal"));
        QCOMPARE(text(h, "subagentsTotal"), QString("2 total"));
        QVERIFY(h.shown("subagentRow-t1:e2"));
        QVERIFY(h.shown("subagentRow-t1:e3"));
        QVERIFY(h.shown("subagentPulse-t1:e3"));
        QVERIFY(!h.shown("subagentPulse-t1:e2"));
        QVERIFY(!h.shown("subagentsEmpty"));
        h.workspace.openConversation("01OTHER", "Outra");
        QTRY_VERIFY(h.shown("subagentsEmpty"));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theContextPanelBreaksTheFigureDownAndSaysItIsAnEstimate() {
        Harness h;
        QVERIFY(open(h));
        clickRow(h, "context");
        QTRY_VERIFY(h.shown("contextPercentLabel"));
        QCOMPARE(text(h, "contextPercentLabel"), QString("about 46%"));
        QCOMPARE(digits(text(h, "contextInput")), QString("12345"));
        QCOMPARE(digits(text(h, "contextCache")), QString("80000"));
        QCOMPARE(digits(text(h, "contextOutput")), QString("1500"));
        QCOMPARE(digits(text(h, "contextUsed")), QString("92345"));
        QCOMPARE(digits(text(h, "contextWindow")), QString("200000"));
        QCOMPARE(text(h, "contextModel"), QString("claude-opus-5-5"));
        QVERIFY(h.shown("contextNote"));
        h.workspace.openConversation("01OTHER", "Outra");
        QTRY_VERIFY(h.shown("contextUnknown"));
        QVERIFY_NO_QML_WARNINGS(h);
    }
};

QTEST_MAIN(RightBarUiTests)
#include "rightbar_ui_tests.moc"

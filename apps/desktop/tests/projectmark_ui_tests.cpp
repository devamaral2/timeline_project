#include <QJsonDocument>
#include <QQuickItem>
#include <QQuickWindow>
#include <QtTest>

#include "testsupport.h"

using testsupport::Harness;

namespace {

const QString kTarget = "M2 8h12 M8 2v12";
const QString kWave = "M2 8c1 -3 3 -3 4 0";

QJsonObject catalog() {
    return QJsonDocument::fromJson(R"({"version":"v1","grid":16,"strokeWidth":1.4,"categories":[],"colors":[],
        "glyphs":[{"id":"target","paths":["M2 8h12","M8 2v12"]},{"id":"wave","paths":["M2 8c1 -3 3 -3 4 0"]}]})")
        .object();
}

// The project of the made-up server: its name says nothing about the mark.
const QByteArray kConversation = R"json({
  "id": "01CHAT", "kind": "chat", "route": "steps", "status": "completed", "title": "Planejar",
  "project": {"id": "01PROJ", "name": "diario", "personal": true, "glyph": "target", "hue": 92}, "turnId": "t1",
  "turns": [{"id": "t1", "route": "steps", "status": "completed", "text": "oi",
    "entities": [{"kind": "artifact", "id": "N1", "name": "Router notes", "artifactType": "text", "operation": "create"}],
    "trace": {"status": "done", "fields": [], "entries": []}}]
})json";

// A thread names its project only by the id: the mark comes from the list of projects.
ThreadItem card(const QString &id, const QString &projectId) {
    ThreadItem item;
    item.id = id;
    item.kind = "chat";
    item.status = "completed";
    item.title = "Thread " + id;
    item.projectId = projectId;
    return item;
}

TaskItem block(const QString &id, const QString &glyph, int hue) {
    TaskItem item;
    item.id = id;
    item.kind = "common";
    item.status = "todo";
    item.name = "Task " + id;
    item.projectName = "casa";
    item.projectGlyph = glyph;
    item.projectHue = hue;
    item.startedAt = "2026-12-05T13:00:00.000Z";
    return item;
}

void seed(Harness &h) {
    h.api.setThreads({card("T1", "01PROJ"), card("T2", "02PROJ")});
    h.api.setAgendaBlocks({block("A1", "target", 301)});
    Artifact notes;
    notes.id = "N1";
    notes.name = "Router notes";
    notes.type = "text";
    notes.body = "text";
    notes.projectName = "casa";
    notes.projectGlyph = "wave";
    notes.projectHue = 196;
    h.api.setArtifacts({notes});
    h.api.setProjects({{"01PROJ", "diario", true, "target", 92}, {"02PROJ", "casa", false, "wave", -1}});
    h.api.setRequests({RequestDto::fromJson(QJsonDocument::fromJson(kConversation).object())});
    h.agenda.setClock([] { return QDateTime(QDate(2026, 12, 5), QTime(13, 0), QTimeZone::utc()); });
}

// The glyph drawn inside the item with this name (or that item, when it is one).
QQuickItem *glyphIn(const Harness &h, const QString &name) {
    QQuickItem *from = h.find(name);
    if (!from || from->property("pathData").isValid())
        return from;
    return testsupport::item(from, "projectGlyph");
}

QString pathIn(const Harness &h, const QString &name) {
    QQuickItem *glyph = glyphIn(h, name);
    return glyph ? glyph->property("pathData").toString() : QString("no glyph in " + name);
}

QColor tintIn(const Harness &h, const QString &name) {
    QQuickItem *glyph = glyphIn(h, name);
    return glyph ? glyph->property("tint").value<QColor>() : QColor();
}

} // namespace

// The mark the server sends is what the window draws, wherever a project shows.
class ProjectMarkUiTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { qputenv("QT_QUICK_CONTROLS_STYLE", "Material"); }

    void theThreeListsDrawTheMarkOfTheServer() {
        Harness h;
        seed(h);
        h.api.setMarkCatalog(catalog());
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_COMPARE(pathIn(h, "threadRow-T1"), kTarget);
        QCOMPARE(tintIn(h, "threadRow-T1"), h.theme.projectColor(92));
        QCOMPARE(pathIn(h, "threadRow-T2"), kWave);
        QCOMPARE(tintIn(h, "threadRow-T2"), h.theme.muted());

        h.workspace.setSidebarMode("agenda");
        QTRY_COMPARE(pathIn(h, "agendaRow-A1"), kTarget);
        QCOMPARE(tintIn(h, "agendaRow-A1"), h.theme.projectColor(301));

        h.workspace.setSidebarMode("artifacts");
        QTRY_COMPARE(pathIn(h, "artifactRow-N1"), kWave);
        QCOMPARE(tintIn(h, "artifactRow-N1"), h.theme.projectColor(196));
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void theChatTheRightBarAndTheNewChatDrawItToo() {
        Harness h;
        seed(h);
        h.api.setMarkCatalog(catalog());
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        h.workspace.openConversation("01CHAT", "Planejar");
        const QColor chosen = h.theme.projectColor(92);

        QTRY_COMPARE(pathIn(h, "chatTabProject_0"), kTarget);
        QCOMPARE(tintIn(h, "chatTabProject_0"), chosen);
        QTRY_COMPARE(pathIn(h, "rightBarItem-project"), kTarget);
        QCOMPARE(tintIn(h, "rightBarItem-project"), chosen);

        h.workspace.openTool("project");
        QTRY_COMPARE(pathIn(h, "projectHeader"), kTarget);
        QCOMPARE(tintIn(h, "projectHeader"), chosen);
        QCOMPARE(pathIn(h, "contextPanelProject"), kTarget);
        QCOMPARE(tintIn(h, "contextPanelProject"), chosen);
        h.click(h.find("projectChange"));
        QTRY_COMPARE(pathIn(h, "projectPick-01PROJ"), kTarget);
        QCOMPARE(tintIn(h, "projectPick-01PROJ"), chosen);

        h.workspace.openArtifact("N1");
        QTRY_COMPARE(pathIn(h, "artifactReaderProject"), kWave);
        QCOMPARE(tintIn(h, "artifactReaderProject"), h.theme.projectColor(196));

        h.workspace.setNewChatOpen(true);
        QTRY_COMPARE(pathIn(h, "newChatProject-0"), kTarget);
        QCOMPARE(tintIn(h, "newChatProject-0"), chosen);
        QVERIFY_NO_QML_WARNINGS(h);
    }

    void withoutACatalogTheMarksPlaceStaysEmptyUntilItArrives() {
        Harness h;
        seed(h); // the server has no catalog route: a 404
        QVERIFY(h.load());
        QVERIFY(h.signIn());
        QTRY_VERIFY(h.find("threadRow-T1"));
        QQuickItem *glyph = glyphIn(h, "threadRow-T1");
        QVERIFY(glyph);
        QCOMPARE(glyph->property("pathData").toString(), QString());
        QTRY_VERIFY(glyph->width() > 0); // the place is kept
        QCOMPARE(glyph->width(), glyph->property("size").toReal());

        h.api.setMarkCatalog(catalog());
        h.api.setThreads({card("T1", "01PROJ"), card("T3", "02PROJ")});
        h.workspace.notifyTasksChanged(); // a new reference asks again
        QTRY_COMPARE(pathIn(h, "threadRow-T1"), kTarget);
        QTRY_COMPARE(pathIn(h, "threadRow-T3"), kWave);
        QVERIFY_NO_QML_WARNINGS(h);
    }
};

QTEST_MAIN(ProjectMarkUiTests)
#include "projectmark_ui_tests.moc"

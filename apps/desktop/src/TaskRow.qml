import QtQuick
import QtQuick.Layouts

// One agent task in the list: its glyph (the Situation of a completed task,
// else the status), the title, the status word and the route on the left of the
// second line (the Hermes robot, a provider mark, the Assistant, or the kind of
// a task that is not a chat) and the project's line glyph with its name on the
// right. No time of any kind. `row` is a TaskList row; a click opens a chat's
// conversation in a tab and does nothing on the other kinds.
Rectangle {
    id: root

    property var row
    property bool divider: true

    readonly property string rowId: row ? row.id : ""
    readonly property bool openable: row ? row.openable === true : false
    readonly property bool current: openable && workspace.activeConversationId === rowId

    Wording {
        id: wording
    }

    objectName: "taskRow-" + rowId
    implicitHeight: content.implicitHeight + 20
    color: current ? theme.surfaceAlt : hover.hovered && openable ? theme.surface : "transparent"

    function providerLabel(provider) {
        switch (provider) {
        case "anthropic":
            return "Claude";
        case "openai":
            return "OpenAI";
        case "openrouter":
            return "OpenRouter";
        default:
            return provider;
        }
    }
    function glyphTip(glyph) {
        switch (glyph) {
        case "reviewed":
            return qsTr("Reviewed");
        case "bookmarked":
            return qsTr("Bookmarked");
        default:
            return qsTr("To review");
        }
    }

    Accessible.role: openable ? Accessible.Button : Accessible.ListItem
    Accessible.name: row ? row.title : ""

    RowLayout {
        id: content
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
        anchors.rightMargin: 12
        anchors.topMargin: 10
        spacing: 10

        SituationGlyph {
            objectName: "taskGlyph"
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: 1
            kind: root.row ? root.row.glyph : "review"
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 4

            Text {
                objectName: "taskTitle"
                Layout.fillWidth: true
                text: root.row ? root.row.title : ""
                color: theme.fg
                font.pixelSize: theme.textTitle
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            // The second line: the route at the left, the project at the right.
            Item {
                Layout.fillWidth: true
                implicitHeight: 16

                ProjectMark {
                    id: project
                    objectName: "taskProject"
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(implicitWidth, 96)
                    projectName: root.row ? root.row.projectName : ""
                    glyph: root.row ? root.row.projectGlyph : ""
                    hue: root.row ? root.row.projectHue : -1
                    size: 14
                    nameSize: theme.textBody
                    nameBold: false
                    nameColor: theme.muted
                    spacing: 6
                }
                // The status in words, then the route: Hermes, a provider, the Assistant, or
                // (for a task that is not a chat) its kind.
                RowLayout {
                    objectName: "taskRoute"
                    anchors.left: parent.left
                    anchors.right: project.left
                    anchors.rightMargin: 8
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 5
                    readonly property string kind: root.row ? root.row.routeKind : "assistant"

                    Text {
                        objectName: "taskStatus"
                        Layout.rightMargin: 3
                        text: root.row ? wording.statusWord(root.row.status) : ""
                        color: root.row && root.row.status === "failed" ? theme.destructive
                               : root.row && (root.row.status === "waiting" || root.row.status === "interrupted") ? theme.warning
                               : theme.muted
                        font.pixelSize: theme.textBody
                        font.weight: Font.Medium
                    }
                    Icon {
                        visible: parent.kind === "hermes"
                        name: "robot"
                        size: 13
                        color: theme.muted
                    }
                    Rectangle {
                        visible: parent.kind === "provider"
                        implicitWidth: 13
                        implicitHeight: 13
                        radius: Math.min(3, theme.radius)
                        color: "transparent"
                        border.width: 1
                        border.color: theme.input

                        Text {
                            anchors.centerIn: parent
                            text: root.row ? root.providerLabel(root.row.provider).charAt(0) : ""
                            color: theme.muted
                            font.pixelSize: theme.textMicro
                            font.weight: Font.DemiBold
                        }
                    }
                    Text {
                        objectName: "taskRouteLabel"
                        Layout.fillWidth: true
                        text: parent.kind === "hermes" ? "Hermes"
                              : parent.kind === "local" ? "Claude (local)"
                              : parent.kind === "provider" ? root.providerLabel(root.row.provider)
                              : parent.kind === "type" ? root.row.kind : qsTr("Assistant")
                        color: theme.muted
                        font.pixelSize: theme.textBody
                        elide: Text.ElideRight
                    }
                }
            }
        }
    }

    Divider {
        visible: root.divider
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: 38
    }

    HoverHandler {
        id: hover
        cursorShape: root.openable ? Qt.PointingHandCursor : Qt.ArrowCursor
    }
    TapHandler {
        // A task that is not a chat (a cron, a deploy, a saved page) has no conversation to open.
        enabled: root.openable
        onTapped: workspace.openConversation(root.rowId, root.row ? root.row.title : "")
    }
}

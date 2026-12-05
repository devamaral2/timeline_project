import QtQuick
import QtQuick.Layouts

// One chat task in the list: its Situation glyph, the title, the route on the
// left of the second line (the Hermes robot, a provider mark, or the Assistant)
// and the project's line glyph with its name on the right. No time of any kind.
// `row` is a TaskList row; a click opens the conversation in a tab.
Rectangle {
    id: root

    property var row
    property bool divider: true

    readonly property string rowId: row ? row.id : ""
    readonly property bool current: rowId !== "" && workspace.activeConversationId === rowId

    objectName: "taskRow-" + rowId
    implicitHeight: content.implicitHeight + 20
    color: current ? theme.surfaceAlt : hover.hovered ? theme.surface : "transparent"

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

    Accessible.role: Accessible.Button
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
                    width: Math.min(implicitWidth, 120)
                    projectName: root.row ? root.row.projectName : ""
                    personal: root.row ? root.row.personal : false
                    size: 14
                    nameSize: theme.textBody
                    nameBold: false
                    nameColor: theme.muted
                    spacing: 6
                }
                // The route: Hermes, a provider, or the Assistant.
                RowLayout {
                    objectName: "taskRoute"
                    anchors.left: parent.left
                    anchors.right: project.left
                    anchors.rightMargin: 8
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 5
                    readonly property string kind: root.row ? root.row.routeKind : "assistant"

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
                              : parent.kind === "provider" ? root.providerLabel(root.row.provider) : qsTr("Assistant")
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
        cursorShape: Qt.PointingHandCursor
    }
    TapHandler {
        onTapped: workspace.openConversation(root.rowId, root.row ? root.row.title : "")
    }
}

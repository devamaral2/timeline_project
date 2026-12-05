import QtQuick
import QtQuick.Layouts

// One Claude Code Session in the Claude mode of the left bar: its state mark,
// the name and the time of the last activity on the first line; the git branch
// on the second, and for a session open now its state and where it runs
// (terminal, Claude app, Candeia). `row` is a ClaudeSessions row; a click asks
// for the session (`workspace.openClaudeSession`).
Rectangle {
    id: root

    property var row
    property bool divider: true

    readonly property string rowId: row ? row.id : ""
    readonly property string status: row ? row.status : ""
    readonly property string stateText: status === "busy" ? qsTr("Working")
                                        : status === "waiting" ? qsTr("Waiting for you")
                                        : status === "idle" ? qsTr("Idle") : ""
    readonly property string originText: {
        switch (row ? row.origin : "") {
        case "terminal":
            return qsTr("Terminal");
        case "claudeApp":
            return qsTr("Claude app");
        case "candeia":
            return "Candeia";
        case "":
            return "";
        default:
            return qsTr("Other app");
        }
    }

    objectName: "claudeRow-" + rowId
    implicitHeight: content.implicitHeight + 20
    color: hover.hovered ? theme.surface : "transparent"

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

        // The state mark: a breathing dot while it works, a ring in the warning
        // colour while it waits for you, a still dot while idle, a thin ring when saved.
        Item {
            objectName: "claudeStateMark"
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: 1
            implicitWidth: 16
            implicitHeight: 16

            SituationGlyph {
                visible: root.status === "busy"
                anchors.centerIn: parent
                kind: "pulse"
                size: 16
            }
            Rectangle {
                visible: root.status !== "busy"
                anchors.centerIn: parent
                width: root.status === "" ? 8 : 9
                height: width
                radius: width / 2
                color: root.status === "idle" ? theme.muted : "transparent"
                border.width: root.status === "idle" ? 0 : root.status === "waiting" ? 2 : 1
                border.color: root.status === "waiting" ? theme.warning : theme.input
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 4

            RowLayout {
                Layout.fillWidth: true
                spacing: 8

                Text {
                    objectName: "claudeTitle"
                    Layout.fillWidth: true
                    text: root.row ? root.row.title : ""
                    color: theme.fg
                    font.pixelSize: theme.textTitle
                    font.weight: Font.Medium
                    elide: Text.ElideRight
                }
                Text {
                    objectName: "claudeTime"
                    text: root.row ? root.row.timeLabel : ""
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    font.family: theme.mono
                }
            }
            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                visible: branch.text !== "" || stateLabel.text !== ""

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 5
                    visible: branch.text !== ""

                    Icon {
                        name: "worktree"
                        size: 12
                        color: theme.muted
                    }
                    Text {
                        id: branch
                        objectName: "claudeBranch"
                        Layout.fillWidth: true
                        text: root.row ? root.row.branch : ""
                        color: theme.muted
                        font.pixelSize: theme.textBody
                        font.family: theme.mono
                        elide: Text.ElideRight
                    }
                }
                Item {
                    visible: branch.text === ""
                    Layout.fillWidth: true
                }
                Text {
                    id: stateLabel
                    objectName: "claudeState"
                    Layout.maximumWidth: Math.round(150 * theme.textScale)
                    text: root.stateText === "" ? "" : root.stateText + " · " + root.originText
                    color: root.status === "busy" ? theme.brand : root.status === "waiting" ? theme.warning : theme.muted
                    font.pixelSize: theme.textBody
                    elide: Text.ElideRight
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
        onTapped: workspace.openClaudeSession(root.rowId)
    }
}

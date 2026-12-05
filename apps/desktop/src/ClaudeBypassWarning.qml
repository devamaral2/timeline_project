import QtQuick
import QtQuick.Layouts

// Over a Claude Code Session whose process runs in the mode that skips every permission (the
// user's own Claude settings, or a program that switched it): Candeia always asks for the
// default mode, so seeing this is unusual. Says so and offers the default mode. State is
// `chat.activeClaude`.
Rectangle {
    id: root

    readonly property var info: chat.activeClaude

    objectName: "claudeBypassWarning"
    visible: chat.activeKind === "claude" && info.bypass === true
    implicitHeight: row.implicitHeight + 16
    color: theme.surface

    RowLayout {
        id: row
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        anchors.leftMargin: 16
        anchors.rightMargin: 16
        spacing: 8

        StatusDot {
            tone: theme.warning
        }
        Text {
            objectName: "claudeBypassText"
            Layout.fillWidth: true
            text: qsTr("This session runs in bypass mode: Claude Code does everything without asking you.")
            color: theme.fg
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }
        DialogButton {
            objectName: "claudeBypassSwitch"
            label: qsTr("Switch to Default")
            onClicked: chat.setClaudePermissionMode("default")
        }
    }
    Divider {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        tone: theme.border
    }
}

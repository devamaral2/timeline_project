import QtQuick
import QtQuick.Layouts

// The strip over a Claude Code Session's conversation that says where the
// session is open when that is not here (the terminal, the Claude app, another
// program): the tab follows it live and cannot write to it. A closed session,
// or one this app started, has none. State is `chat.activeClaude`.
Rectangle {
    id: root

    readonly property var info: chat.activeClaude
    readonly property string originText: {
        switch (info.origin) {
        case "terminal":
            return qsTr("Terminal");
        case "claudeApp":
            return qsTr("Claude app");
        case "candeia":
            return qsTr("Candeia");
        default:
            return qsTr("Other app");
        }
    }
    readonly property string stateText: info.status === "busy" ? qsTr("Working")
                                        : info.status === "waiting" ? qsTr("Waiting for you")
                                        : info.status === "idle" ? qsTr("Idle") : ""

    objectName: "claudeBanner"
    visible: chat.activeKind === "claude" && info.banner === true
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

        Icon {
            name: "claude"
            size: 13
            color: theme.brandText
        }
        Text {
            objectName: "claudeBannerText"
            Layout.fillWidth: true
            text: qsTr("Open in %1").arg(root.originText) + (root.stateText !== "" ? " · " + root.stateText : "")
                  + " · " + qsTr("followed live, read only")
            color: theme.fg
            font.pixelSize: theme.textBody
            elide: Text.ElideRight
        }
    }
    Divider {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        tone: theme.border
    }
}

import QtQuick
import QtQuick.Controls

// The message box under the conversation. Ticket 263 makes it work (route,
// effort, attachments, send); this is its frame, so the layout is settled.
Item {
    id: root

    objectName: "composer"
    implicitHeight: box.implicitHeight + 24

    Rectangle {
        id: box
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 16
        width: Math.min(parent.width - 40, 740)
        implicitHeight: 96
        radius: Math.min(10, theme.radius)
        color: theme.surface
        border.width: 1
        border.color: theme.border

        Label {
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: 14
            text: qsTr("Write to the agent or ask for something in the agenda, work or code… (@ to attach)")
            color: theme.muted
            font.pixelSize: 14
            wrapMode: Text.Wrap
            maximumLineCount: 2
            elide: Text.ElideRight
        }

        Rectangle {
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.margins: 10
            implicitWidth: sendLabel.implicitWidth + 24
            implicitHeight: 28
            radius: Math.min(4, theme.radius)
            color: theme.primary
            opacity: 0.4

            Label {
                id: sendLabel
                anchors.centerIn: parent
                text: qsTr("Send")
                color: theme.primaryFg
                font.pixelSize: 12
                font.weight: Font.Medium
            }
        }
    }
}

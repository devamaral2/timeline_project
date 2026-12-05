import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The conversation. Ticket 263 draws the turns; until a conversation is open it
// shows a quiet hint.
Item {
    objectName: "chatStream"

    ColumnLayout {
        anchors.centerIn: parent
        width: Math.min(parent.width - 48, 420)
        spacing: 12

        Icon {
            Layout.alignment: Qt.AlignHCenter
            name: "robot"
            size: 28
            color: theme.muted
            opacity: 0.7
        }
        Label {
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
            text: qsTr("Pick a task on the left, or press %1 to start a new one").arg("Alt+T")
            color: theme.muted
            font.pixelSize: 13
        }
    }
}

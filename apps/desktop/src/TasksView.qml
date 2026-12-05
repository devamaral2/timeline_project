import QtQuick
import QtQuick.Controls

// Ticket 261 fills this list; until then it says so quietly.
Item {
    objectName: "tasksView"

    Label {
        anchors.centerIn: parent
        width: parent.width - 32
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        text: qsTr("No chat tasks yet")
        color: theme.muted
        font.pixelSize: 13
    }
}

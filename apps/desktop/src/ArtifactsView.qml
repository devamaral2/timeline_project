import QtQuick
import QtQuick.Controls

// Ticket 262 fills this list; until then it says so quietly.
Item {
    objectName: "artifactsView"

    Label {
        anchors.centerIn: parent
        width: parent.width - 32
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        text: qsTr("No artifacts yet")
        color: theme.muted
        font.pixelSize: 13
    }
}

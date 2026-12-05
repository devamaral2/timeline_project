import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// What a panel shows until its ticket fills it in: a quiet icon and sentence.
Item {
    id: root

    property string icon
    property string message: qsTr("Nothing here yet")

    ColumnLayout {
        anchors.centerIn: parent
        width: parent.width - 48
        spacing: 10

        Icon {
            Layout.alignment: Qt.AlignHCenter
            name: root.icon
            size: 22
            color: theme.muted
            opacity: 0.7
        }
        Label {
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
            text: root.message
            color: theme.muted
            font.pixelSize: theme.textLabel
        }
    }
}

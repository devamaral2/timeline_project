import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The state of the Worktree and Commits panels when the conversation has no
// worktree: a quiet icon, one sentence and the reason (`worktree.errorText`).
// Set `objectName` at the use site; the reason is `<objectName>Reason`.
Item {
    id: root

    property string icon: "worktree"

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
            text: inspector.claudeActive ? qsTr("No worktree for this session's folder")
                                         : qsTr("No worktree linked to this conversation")
            color: theme.fg
            font.pixelSize: theme.textLabel
            font.weight: Font.DemiBold
        }
        Label {
            objectName: root.objectName + "Reason"
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
            text: worktree.errorText
            color: theme.muted
            font.pixelSize: theme.textBody
        }
    }
}

import QtQuick
import QtQuick.Dialogs

// The system's folder picker (a portal dialog on Wayland). Loaded only when "Choose
// another folder" is pressed, so nothing here exists until then (and the offscreen tests
// never open it).
FolderDialog {
    id: root

    title: qsTr("Choose a folder")
    onAccepted: claudeOpen.choose(selectedFolder.toString())
    Component.onCompleted: open()
}

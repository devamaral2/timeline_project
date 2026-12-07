import QtQuick
import QtQuick.Dialogs

// The system's folder picker (a portal dialog on Wayland). Loaded only when "Choose
// another folder" is pressed, so nothing here exists until then (and the offscreen tests
// never open it). It says the folder with `picked`; whoever loaded it uses it.
FolderDialog {
    id: root

    signal picked(string folder)

    title: qsTr("Choose a folder")
    onAccepted: picked(selectedFolder.toString())
    Component.onCompleted: open()
}

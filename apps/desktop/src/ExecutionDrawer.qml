import QtQuick

// Ticket 261 fills this in: the agent work in progress, one line collapsed and
// all of it expanded. It takes no room while there is nothing to show.
Item {
    objectName: "executionDrawer"
    visible: false
    implicitHeight: 0
}

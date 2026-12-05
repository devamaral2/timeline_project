import QtQuick

// A small dot that breathes while something runs (a deploy, a subagent).
Rectangle {
    id: root

    property color tone: theme.brand
    property bool running: true

    implicitWidth: 6
    implicitHeight: 6
    radius: width / 2
    color: tone

    SequentialAnimation on opacity {
        running: root.running && root.visible
        loops: Animation.Infinite
        NumberAnimation { to: 0.35; duration: 700 }
        NumberAnimation { to: 1; duration: 700 }
    }
}

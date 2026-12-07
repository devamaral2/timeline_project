import QtQuick

// A small dot that breathes while something runs (a deploy, a subagent). With `running` off it
// is a still status dot (see StatusDot).
Rectangle {
    id: root

    property color tone: theme.brand
    property bool running: true

    implicitWidth: 6
    implicitHeight: 6
    radius: Math.min(width / 2, theme.radius)
    color: tone

    Breath {
        target: root
        running: root.running && root.visible
    }
}

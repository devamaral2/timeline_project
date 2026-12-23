import QtQuick
import QtQuick.Layouts

// A list of blocks of an artifact's screen, one under the other (ADR 0074).
// The server builds the screen; ViewBlock.qml has one drawing for each block.
ColumnLayout {
    id: root

    property var blocks: []
    // The artifact's own hue; below zero, the brand colour.
    property real hue: -1

    spacing: 16

    Repeater {
        model: root.blocks

        delegate: ViewBlock {
            required property var modelData

            Layout.fillWidth: true
            block: modelData
            hue: root.hue
        }
    }
}

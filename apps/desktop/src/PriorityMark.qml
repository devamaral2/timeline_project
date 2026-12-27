import QtQuick

// The priority of a task as four rising bars, like the web's: as many are lit as the level asks
// (urgent all of them, low only the first), the others stay in place, faint.
Row {
    id: root

    property string priority

    readonly property int lit: priority === "urgent" ? 4 : priority === "high" ? 3 : priority === "medium" ? 2 : 1
    readonly property color tint: priority === "urgent" ? theme.destructive : priority === "high" ? theme.warning
                                  : priority === "medium" ? theme.fg : theme.muted

    Wording {
        id: wording
    }

    spacing: 2
    height: 12

    Accessible.role: Accessible.Graphic
    Accessible.name: wording.priorityName(priority)

    Repeater {
        model: 4

        Rectangle {
            required property int index
            y: root.height - height
            width: 2.5
            height: 4.5 + index * 2.5
            radius: width / 2
            color: root.tint
            opacity: index < root.lit ? 1 : 0.25
        }
    }
}

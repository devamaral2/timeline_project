import QtQuick

// When a task is: how far from today (red when it is late) and the date with the hour. `item` is a row of the
// Tasks list or one of its subtasks; `brief` leaves the date out when the distance already says the day.
Row {
    id: root

    property var item
    property bool brief: false

    Wording {
        id: wording
    }

    spacing: 5

    Text {
        id: distance
        objectName: "taskDistance"
        visible: text !== ""
        text: root.item ? wording.taskDistance(root.item) : ""
        color: root.item && root.item.late ? theme.destructive : theme.muted
        font.pixelSize: theme.textSmall
    }
    Text {
        objectName: "taskDate"
        visible: text !== "" && !(root.brief && distance.visible)
        text: root.item ? wording.taskDate(root.item) : ""
        color: theme.muted
        font.pixelSize: theme.textSmall
    }
}

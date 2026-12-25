import QtQuick

// One task of the person in the list, like the web's card: the name with its kind (word and icon), then the
// project, when (or the rule of its series) and the tags, which take another line when they do not fit, with the
// priority at the end. No status: the drawer it is in says it. The subtasks come below, under a line that counts the
// ones done and folds them. `row` is a TaskList row.
Item {
    id: root

    property var row
    property bool divider: false // a line above it

    readonly property string rowId: row ? row.id : ""
    readonly property var subtasks: row ? row.subtasks : []

    Wording {
        id: wording
    }

    objectName: "taskRow-" + rowId
    implicitHeight: content.implicitHeight + 22

    Accessible.role: Accessible.ListItem
    Accessible.name: row ? row.title : ""

    // Positioners, not layouts: see ListDrawer.qml.
    Column {
        id: content
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
        anchors.rightMargin: 12
        anchors.topMargin: 11
        spacing: 5

        Item {
            width: parent.width
            height: Math.max(title.implicitHeight, 18)

            Text {
                id: title
                objectName: "taskTitle"
                anchors.left: parent.left
                anchors.right: kind.left
                anchors.rightMargin: 10
                anchors.verticalCenter: parent.verticalCenter
                text: root.row ? root.row.title : ""
                color: theme.fg
                font.pixelSize: theme.textTitle
                elide: Text.ElideRight
            }
            Row {
                id: kind
                readonly property string name: root.row ? root.row.kind : "common"
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                spacing: 6

                Text {
                    objectName: "taskKind"
                    anchors.verticalCenter: parent.verticalCenter
                    text: wording.kindName(kind.name)
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                }
                Icon {
                    anchors.verticalCenter: parent.verticalCenter
                    name: kind.name
                    size: 15
                    color: kind.name === "meal" ? theme.meal : kind.name === "sleep" ? theme.sleep
                           : kind.name === "training" ? theme.training : theme.routine
                }
            }
        }
        Item {
            width: parent.width
            height: facts.implicitHeight

            Flow {
                id: facts
                anchors.left: parent.left
                anchors.right: priority.left
                anchors.rightMargin: 10
                spacing: 8

                ProjectMark {
                    objectName: "taskProject"
                    width: Math.min(implicitWidth, facts.width)
                    projectName: root.row ? root.row.projectName : ""
                    glyph: root.row ? root.row.projectGlyph : ""
                    hue: root.row ? root.row.projectHue : -1
                    size: 14
                    nameSize: theme.textSmall
                    nameBold: false
                    nameColor: theme.muted
                    spacing: 6
                }
                Text {
                    objectName: "taskRule"
                    visible: text !== ""
                    width: Math.min(implicitWidth, facts.width)
                    text: root.row && root.row.rule.frequency !== undefined ? wording.rule(root.row.rule) : ""
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                    elide: Text.ElideRight
                }
                TaskWhen {
                    visible: root.row && root.row.rule.frequency === undefined && root.row.when.date !== undefined
                    item: root.row
                }
                Repeater {
                    model: root.row ? root.row.tags : []

                    Text {
                        required property string modelData
                        width: Math.min(implicitWidth, facts.width)
                        text: "#" + modelData
                        color: theme.muted
                        opacity: 0.8
                        font.pixelSize: theme.textSmall
                        elide: Text.ElideRight
                    }
                }
            }
            PriorityMark {
                id: priority
                objectName: "taskPriority"
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.topMargin: 1
                priority: root.row ? root.row.priority : ""
            }
        }
        // The line that counts the subtasks and folds them.
        Item {
            id: fold
            objectName: "taskSubtasks-" + root.rowId
            visible: root.subtasks.length > 0
            width: parent.width
            height: 20

            activeFocusOnTab: true
            Keys.onReturnPressed: tasks.toggleSubtasks(root.rowId)
            Keys.onEnterPressed: tasks.toggleSubtasks(root.rowId)
            Keys.onSpacePressed: tasks.toggleSubtasks(root.rowId)

            Accessible.role: Accessible.Button
            Accessible.name: qsTr("Subtasks of “%1”: %2").arg(root.row ? root.row.title : "").arg(progress.text)

            Icon {
                id: arrow
                anchors.left: parent.left
                anchors.verticalCenter: parent.verticalCenter
                name: "chevronRight"
                size: 11
                color: theme.muted
                rotation: root.row && root.row.subtasksOpen ? 90 : 0
            }
            Text {
                id: progress
                objectName: "taskProgress"
                anchors.left: arrow.right
                anchors.leftMargin: 6
                anchors.verticalCenter: parent.verticalCenter
                text: root.row ? qsTr("%1 of %n done", "", root.row.subtasksTotal).arg(root.row.subtasksDone) : ""
                color: foldHover.hovered ? theme.fg : theme.muted
                font.pixelSize: theme.textSmall
            }
            HoverHandler {
                id: foldHover
                cursorShape: Qt.PointingHandCursor
            }
            TapHandler {
                onTapped: tasks.toggleSubtasks(root.rowId)
            }
            FocusRing {
                control: fold
                cornerRadius: theme.corners[4]
            }
        }
        Repeater {
            model: root.row && root.row.subtasksOpen ? root.subtasks : []

            Item {
                id: subtask
                required property var modelData
                objectName: "subtask-" + modelData.id
                width: content.width
                height: Math.max(subtaskTitle.implicitHeight, 18)

                Text {
                    id: subtaskTitle
                    anchors.left: parent.left
                    anchors.leftMargin: 17 + subtask.modelData.depth * 12
                    anchors.right: subtaskWhen.left
                    anchors.rightMargin: 8
                    anchors.verticalCenter: parent.verticalCenter
                    text: subtask.modelData.title
                    color: subtask.modelData.closed ? theme.muted : theme.fg
                    font.pixelSize: theme.textBody
                    font.strikeout: subtask.modelData.closed
                    elide: Text.ElideRight
                }
                TaskWhen {
                    id: subtaskWhen
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    item: subtask.modelData
                    brief: true
                }
            }
        }
    }

    Divider {
        visible: root.divider
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
    }
}

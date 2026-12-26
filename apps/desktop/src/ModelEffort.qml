import QtQuick
import QtQuick.Layouts

// The foot of the model sheet: the reasoning effort (steps, "Think before answering" or a sentence) and the switches the connection has.
Item {
    id: root

    readonly property var picker: chat.picker
    readonly property var effort: picker.effort
    readonly property var levels: effort.levels || []
    readonly property int chosenIndex: levels.findIndex(level => level.id === effort.chosen)

    implicitHeight: column.implicitHeight

    component Toggle: Item {
        id: toggle

        property string label
        property string hint
        property bool on
        signal toggled(bool on)

        width: column.width
        implicitHeight: Math.round(48 * theme.textScale)

        Accessible.role: Accessible.CheckBox
        Accessible.name: label
        Accessible.description: hint
        Accessible.checked: on

        RowLayout {
            anchors.fill: parent
            spacing: 12

            Text {
                text: toggle.label
                color: theme.fg
                font.pixelSize: theme.textTitle
                font.weight: Font.Medium
            }
            Text {
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignRight
                text: toggle.hint
                color: theme.muted
                font.pixelSize: theme.textBody
                elide: Text.ElideRight
            }
            Rectangle {
                Layout.preferredWidth: 44
                Layout.preferredHeight: 26
                radius: 13
                color: toggle.on ? theme.fg : theme.input

                Rectangle {
                    x: toggle.on ? 21 : 3
                    y: 3
                    width: 20
                    height: 20
                    radius: 10
                    color: theme.surface

                    Behavior on x {
                        NumberAnimation { duration: 160; easing.type: Easing.OutCubic }
                    }
                }
            }
        }
        HoverHandler {
            cursorShape: Qt.PointingHandCursor
        }
        TapHandler {
            onTapped: toggle.toggled(!toggle.on)
        }
    }

    Divider {
        width: parent.width
    }
    Column {
        id: column

        x: 20
        width: parent.width - 40

        Item {
            visible: root.effort.kind === "text" && note.text !== ""
            width: parent.width
            height: Math.max(Math.round(60 * theme.textScale), note.implicitHeight)

            Text {
                id: note
                objectName: "modelEffortText"
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                text: root.effort.text || ""
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
        }

        Column {
            visible: root.effort.kind === "steps"
            width: parent.width
            topPadding: 10
            spacing: 4

            Text {
                text: qsTr("Effort")
                color: theme.muted
                font.pixelSize: theme.textBody
            }
            Row {
                width: parent.width
                spacing: 4

                Repeater {
                    model: root.effort.kind === "steps" ? root.levels : []

                    Item {
                        id: step

                        required property var modelData
                        required property int index
                        readonly property bool chosen: index === root.chosenIndex

                        objectName: "modelLevel_" + modelData.id
                        width: (parent.width - (root.levels.length - 1) * 4) / root.levels.length
                        height: Math.round(64 * theme.textScale)

                        Accessible.role: Accessible.RadioButton
                        Accessible.name: modelData.name
                        Accessible.checked: chosen

                        Rectangle {
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.bottom: stepLabel.top
                            anchors.bottomMargin: 4
                            height: 6 + 22 * step.index / Math.max(1, root.levels.length - 1)
                            radius: 4
                            color: step.index <= root.chosenIndex ? theme.fg : stepHover.hovered ? theme.muted : theme.border
                        }
                        Text {
                            id: stepLabel
                            anchors.bottom: parent.bottom
                            anchors.bottomMargin: 8
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: step.modelData.name
                            color: step.chosen ? theme.fg : theme.muted
                            font.pixelSize: root.levels.length > 6 ? theme.textTiny : theme.textSmall
                            font.weight: step.chosen ? Font.DemiBold : Font.Normal
                        }
                        HoverHandler {
                            id: stepHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        TapHandler {
                            onTapped: root.picker.setLevel(step.modelData.id)
                        }
                    }
                }
            }
        }

        Toggle {
            objectName: "modelThink"
            visible: root.effort.kind === "think"
            label: qsTr("Think before answering")
            hint: qsTr("Slower")
            on: root.effort.on === true
            onToggled: on => root.picker.setThinking(on)
        }

        Repeater {
            model: root.picker.switches

            Toggle {
                required property var modelData

                objectName: "modelSwitch_" + modelData.id
                label: modelData.label
                hint: modelData.hint
                on: modelData.on
                onToggled: on => root.picker.setSwitch(modelData.id, on)
            }
        }
    }
}

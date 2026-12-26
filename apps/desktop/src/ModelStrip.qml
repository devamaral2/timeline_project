import QtQuick

// The tabs of the model sheet: the favourites, the person's computer and the providers connected. The wheel scrolls it sideways, and so
// do the arrows that show at an end with more behind it.
Item {
    id: root

    readonly property var picker: chat.picker

    implicitHeight: Math.round(76 * theme.textScale)

    function reveal() {
        const index = picker.strip.findIndex(item => item.id === picker.block);
        if (index >= 0)
            list.positionViewAtIndex(index, ListView.Contain);
    }
    function slide(by) {
        list.contentX = Math.max(0, Math.min(list.contentWidth - list.width, list.contentX + by));
    }

    Component.onCompleted: Qt.callLater(reveal)
    Connections {
        target: root.picker
        function onBlockChanged() {
            Qt.callLater(root.reveal);
        }
    }

    ListView {
        id: list

        objectName: "modelStrip"
        anchors.fill: parent
        anchors.leftMargin: 14
        anchors.rightMargin: 14
        orientation: ListView.Horizontal
        spacing: 2
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: root.picker.strip

        delegate: Item {
            id: tab

            required property var modelData
            readonly property bool current: root.picker.block === modelData.id && !root.picker.searching

            objectName: "modelTab_" + modelData.id
            width: Math.min(124, Math.max(64, Math.ceil(label.implicitWidth) + 8))
            height: list.height

            Accessible.role: Accessible.PageTab
            Accessible.name: modelData.name
            Accessible.selected: current

            Rectangle {
                id: plate

                anchors.horizontalCenter: parent.horizontalCenter
                y: 4
                width: 44
                height: 44
                radius: theme.corners[14]
                color: hover.hovered ? theme.hover : theme.surface
                border.width: 1
                border.color: tab.current ? theme.fg : theme.border

                BrandMark {
                    anchors.centerIn: parent
                    visible: tab.modelData.mark !== ""
                    mark: tab.modelData.mark
                }
                Icon {
                    anchors.centerIn: parent
                    visible: tab.modelData.mark === ""
                    name: tab.modelData.id === "computer" ? "computer" : "star"
                    size: 22
                }
            }
            Text {
                id: label

                anchors.top: plate.bottom
                anchors.topMargin: 4
                anchors.horizontalCenter: parent.horizontalCenter
                width: Math.min(implicitWidth, tab.width)
                text: tab.modelData.name
                textFormat: Text.PlainText
                color: tab.current ? theme.fg : theme.muted
                font.pixelSize: theme.textSmall
                font.weight: tab.current ? Font.DemiBold : Font.Normal
                elide: Text.ElideRight
            }
            HoverHandler {
                id: hover
                cursorShape: Qt.PointingHandCursor
            }
            TapHandler {
                onTapped: {
                    root.picker.query = "";
                    root.picker.showBlock(tab.modelData.id);
                }
            }
        }

        WheelHandler {
            acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
            orientation: Qt.Vertical
            onWheel: event => root.slide(-event.angleDelta.y)
        }
    }

    Repeater {
        model: 2

        Rectangle {
            id: arrow

            required property int index
            readonly property bool after: index === 1

            objectName: after ? "modelStripAfter" : "modelStripBefore"
            visible: after ? list.contentX < list.contentWidth - list.width - 1 : list.contentX > 1
            anchors.left: after ? undefined : parent.left
            anchors.right: after ? parent.right : undefined
            width: 44
            height: parent.height - 1
            gradient: Gradient {
                orientation: Gradient.Horizontal
                GradientStop { position: 0; color: arrow.after ? Qt.alpha(theme.surface, 0) : theme.surface }
                GradientStop { position: 0.5; color: theme.surface }
                GradientStop { position: 1; color: arrow.after ? theme.surface : Qt.alpha(theme.surface, 0) }
            }

            Icon {
                anchors.verticalCenter: parent.verticalCenter
                x: arrow.after ? parent.width - width - 6 : 6
                name: arrow.after ? "chevronRight" : "chevronLeft"
                size: 20
            }
            HoverHandler {
                cursorShape: Qt.PointingHandCursor
            }
            TapHandler {
                onTapped: root.slide((arrow.after ? 1 : -1) * list.width * 0.8)
            }
        }
    }

    Divider {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
    }
}

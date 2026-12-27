import QtQuick
import QtQuick.Layouts

// Whose model the sheet chooses: the conversation's, the router's or one of the agents'. Opened by the button at the top of the sheet.
Rectangle {
    id: root

    readonly property var picker: chat.picker
    property real room: 400
    signal closed

    implicitHeight: Math.min(items.implicitHeight + 12, room)
    radius: theme.corners[14]
    color: theme.surface
    border.width: 1
    border.color: theme.border

    // Swallows clicks, so only the veil closes the menu.
    MouseArea {
        anchors.fill: parent
    }

    Flickable {
        anchors.fill: parent
        anchors.margins: 6
        contentHeight: items.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds

        Column {
            id: items

            width: parent.width

            Repeater {
                model: root.picker.menu

                Column {
                    id: entry

                    required property var modelData
                    readonly property bool current: modelData.key === root.picker.target.key

                    width: items.width

                    Item {
                        visible: entry.modelData.first
                        width: parent.width
                        height: visible ? 13 : 0

                        Divider {
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width
                        }
                    }
                    Rectangle {
                        objectName: "modelTarget_" + entry.modelData.key
                        width: parent.width
                        height: Math.round(58 * theme.textScale)
                        radius: theme.corners[10]
                        color: entry.current ? theme.surfaceAlt : entryHover.hovered ? theme.hover : "transparent"

                        Accessible.role: Accessible.RadioButton
                        Accessible.name: entry.modelData.name + ", " + entry.modelData.modelName
                        Accessible.checked: entry.current

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 12
                            anchors.rightMargin: 12
                            spacing: 14

                            AgentIcon {
                                icon: entry.modelData.icon
                                size: 24
                            }
                            Column {
                                Layout.fillWidth: true

                                Text {
                                    width: parent.width
                                    text: entry.modelData.name
                                    textFormat: Text.PlainText
                                    color: theme.fg
                                    font.pixelSize: theme.textTitle
                                    font.weight: entry.current ? Font.DemiBold : Font.Normal
                                    elide: Text.ElideRight
                                }
                                Text {
                                    width: parent.width
                                    text: entry.modelData.when
                                    textFormat: Text.PlainText
                                    color: theme.muted
                                    font.pixelSize: theme.textBody
                                    elide: Text.ElideRight
                                }
                            }
                            BrandMark {
                                visible: entry.modelData.mark !== ""
                                mark: entry.modelData.mark
                                size: 20
                            }
                            Icon {
                                visible: entry.modelData.mark === ""
                                name: "link"
                                size: 20
                                color: theme.muted
                            }
                        }
                        HoverHandler {
                            id: entryHover
                            cursorShape: Qt.PointingHandCursor
                        }
                        TapHandler {
                            onTapped: {
                                root.picker.selectTarget(entry.modelData.key);
                                root.closed();
                            }
                        }
                    }
                }
            }

            Text {
                objectName: "modelMenuStatus"
                visible: root.picker.menuStatus !== "ready"
                width: parent.width
                padding: 12
                text: root.picker.menuStatus === "failed" ? qsTr("Could not load the agents.") : qsTr("Loading…")
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
            PanelButton {
                objectName: "modelMenuRetry"
                visible: root.picker.menuStatus === "failed"
                text: qsTr("Try again")
                onClicked: root.picker.readAgents()
            }
        }
    }
}

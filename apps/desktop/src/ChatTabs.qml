import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The tab strip's contents: one tab per open conversation, then the "+" that
// starts a new one. The tabs are `chat.tabs`; the "+" and its Alt+T key go
// through `workspace.requestNewTab()`, which the chat answers with an empty tab
// even while other conversations run.
Item {
    id: root

    objectName: "chatTabs"
    implicitHeight: 44

    RowLayout {
        anchors.fill: parent
        spacing: 0

        ListView {
            id: strip

            objectName: "chatTabStrip"
            Layout.fillHeight: true
            Layout.preferredWidth: Math.min(contentWidth, root.width - 42)
            orientation: ListView.Horizontal
            interactive: contentWidth > width
            boundsBehavior: Flickable.StopAtBounds
            clip: true
            model: chat.tabs
            currentIndex: chat.activeIndex

            onCurrentIndexChanged: Qt.callLater(() => positionViewAtIndex(currentIndex, ListView.Contain))
            onCountChanged: Qt.callLater(() => positionViewAtIndex(currentIndex, ListView.Contain))

            delegate: Rectangle {
                id: tabItem

                required property var modelData
                required property int index

                objectName: "chatTab_" + index
                width: Math.min(240, Math.max(130, label.implicitWidth + 84))
                height: strip.height
                color: modelData.active ? theme.surface : bodyHover.hovered ? theme.hover : "transparent"

                Accessible.role: Accessible.PageTab
                Accessible.name: label.text

                Rectangle {
                    visible: tabItem.modelData.active
                    anchors.top: parent.top
                    anchors.left: parent.left
                    anchors.right: parent.right
                    height: 2
                    color: theme.brand
                }
                Divider {
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.bottom: parent.bottom
                    vertical: true
                    tone: theme.border
                }

                // Picks the tab: everything but the close button.
                Item {
                    anchors.left: parent.left
                    anchors.top: parent.top
                    anchors.bottom: parent.bottom
                    anchors.right: closeButton.left

                    HoverHandler {
                        id: bodyHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.activate(tabItem.modelData.key)
                    }
                }

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 14
                    anchors.rightMargin: 34
                    spacing: 8

                    Item {
                        Layout.preferredWidth: 14
                        Layout.preferredHeight: 14

                        Rectangle {
                            id: pulse

                            visible: tabItem.modelData.running && tabItem.modelData.kind !== "claude"
                            anchors.centerIn: parent
                            width: 8
                            height: 8
                            radius: Math.min(4, theme.radius)
                            color: theme.brand

                            SequentialAnimation on opacity {
                                running: pulse.visible
                                loops: Animation.Infinite
                                NumberAnimation { to: 0.35; duration: 700 }
                                NumberAnimation { to: 1; duration: 700 }
                            }
                        }
                        // A Claude Code Session wears the Claude mark (never a project glyph).
                        Icon {
                            objectName: "chatTabClaude_" + tabItem.index
                            visible: tabItem.modelData.kind === "claude"
                            anchors.centerIn: parent
                            name: "claude"
                            size: 13
                            color: tabItem.modelData.active ? theme.brand : theme.muted

                            // It breathes while the session works.
                            SequentialAnimation on opacity {
                                running: tabItem.modelData.kind === "claude" && tabItem.modelData.running
                                loops: Animation.Infinite
                                NumberAnimation { to: 0.35; duration: 700 }
                                NumberAnimation { to: 1; duration: 700 }
                            }
                        }
                        ProjectGlyph {
                            visible: !tabItem.modelData.running && tabItem.modelData.kind !== "claude" && tabItem.modelData.projectName !== ""
                            anchors.centerIn: parent
                            size: 13
                            projectName: tabItem.modelData.projectName
                            personal: tabItem.modelData.personal
                        }
                        Rectangle {
                            visible: !tabItem.modelData.running && tabItem.modelData.kind !== "claude" && tabItem.modelData.projectName === ""
                            anchors.centerIn: parent
                            width: 8
                            height: 8
                            radius: Math.min(4, theme.radius)
                            color: theme.input
                        }
                    }
                    Text {
                        id: label

                        Layout.fillWidth: true
                        text: tabItem.modelData.title !== "" ? tabItem.modelData.title
                              : tabItem.modelData.kind === "claude" ? qsTr("Claude Code Session") : qsTr("New chat task")
                        color: tabItem.modelData.active ? theme.fg : theme.muted
                        font.pixelSize: theme.textLabel
                        font.weight: Font.Medium
                        elide: Text.ElideRight
                    }
                }

                Rectangle {
                    id: closeButton

                    objectName: "chatTabClose_" + tabItem.index
                    anchors.right: parent.right
                    anchors.rightMargin: 8
                    anchors.verticalCenter: parent.verticalCenter
                    width: 20
                    height: 20
                    radius: Math.min(4, theme.radius)
                    color: closeHover.hovered ? theme.surfaceAlt : "transparent"
                    opacity: closeHover.hovered ? 1 : 0.7

                    Accessible.role: Accessible.Button
                    Accessible.name: qsTr("Close the tab")

                    Icon {
                        anchors.centerIn: parent
                        name: "close"
                        size: 11
                        color: theme.fg
                    }
                    HoverHandler {
                        id: closeHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.closeTab(tabItem.modelData.key)
                    }
                }
            }
        }

        Rectangle {
            objectName: "newTabButton"
            Layout.preferredWidth: 42
            Layout.fillHeight: true
            color: plusHover.hovered ? theme.surface : "transparent"

            Accessible.role: Accessible.Button
            Accessible.name: qsTr("New chat task (Alt+T)")

            Icon {
                anchors.centerIn: parent
                name: "plus"
                size: 17
                strokeWidth: 1.75
            }
            Divider {
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                vertical: true
                tone: theme.border
            }
            HoverHandler {
                id: plusHover
                cursorShape: Qt.PointingHandCursor
            }
            TapHandler {
                onTapped: workspace.requestNewTab()
            }
            ToolTip.visible: plusHover.hovered
            ToolTip.text: qsTr("New chat task (Alt+T)")
            ToolTip.delay: 700
        }

        Item {
            Layout.fillWidth: true
        }
    }
}

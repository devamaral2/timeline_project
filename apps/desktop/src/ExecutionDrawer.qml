import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The work the agent is doing, pinned above the footer of the left bar in every
// mode: one line and "+N" when collapsed, every run when expanded. It takes no
// room while nothing runs. A chat run opens its tab; other runs (a deploy, a
// transcription) only show their title. The runs are the API's, and nothing
// else: a local chat is here as the thread it is (ticket 289).
Rectangle {
    id: root

    objectName: "executionDrawer"
    Wording {
        id: wording
    }
    readonly property int total: threads.runRows.length
    readonly property var shownRows: workspace.execDrawerExpanded ? threads.runRows : threads.runRows.slice(0, 1)
    readonly property int extra: total - shownRows.length
    visible: total > 0
    implicitHeight: visible ? column.implicitHeight : 0
    color: theme.bg

    ColumnLayout {
        id: column
        anchors.left: parent.left
        anchors.right: parent.right
        spacing: 0

        Divider {
            Layout.fillWidth: true
        }
        Rectangle {
            objectName: "executionToggle"
            Layout.fillWidth: true
            implicitHeight: 34
            color: theme.surfaceAlt
            Accessible.role: Accessible.Button
            Accessible.name: qsTr("Running")

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 12
                anchors.rightMargin: 12
                spacing: 8

                StatusGlyph {
                    kind: "pulse"
                    size: 12
                }
                Text {
                    text: qsTr("Running")
                    color: theme.fg
                    font.pixelSize: theme.textLabel
                    font.weight: Font.Medium
                }
                Text {
                    objectName: "executionCount"
                    Layout.fillWidth: true
                    text: root.total
                    color: theme.brandText
                    font.pixelSize: theme.textBody
                    font.family: theme.mono
                }
                Text {
                    objectName: "executionMore"
                    visible: root.extra > 0
                    text: "+" + root.extra
                    color: theme.muted
                    font.pixelSize: theme.textBody
                    font.family: theme.mono
                }
                Icon {
                    name: "chevronDown"
                    size: 13
                    color: theme.muted
                    rotation: workspace.execDrawerExpanded ? 180 : 0
                    Behavior on rotation {
                        NumberAnimation { duration: 120; easing.type: Easing.OutQuad }
                    }
                }
            }
            TapHandler {
                onTapped: workspace.execDrawerExpanded = !workspace.execDrawerExpanded
            }
            HoverHandler {
                cursorShape: Qt.PointingHandCursor
            }
        }
        Divider {
            Layout.fillWidth: true
        }
        Flickable {
            id: flick
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(contentHeight, 168)
            contentWidth: width
            contentHeight: rows.implicitHeight
            clip: true
            boundsBehavior: Flickable.StopAtBounds

            ScrollBar.vertical: ScrollBar {
            }

            // A positioner, not a layout: see ListDrawer.qml.
            Column {
                id: rows
                width: flick.width

                Repeater {
                    model: root.shownRows

                    Rectangle {
                        id: runRow
                        required property var modelData
                        required property int index
                        readonly property string title: wording.threadTitle(modelData)
                        readonly property bool current: modelData.openable && workspace.activeConversationId === modelData.id

                        objectName: "executionRow-" + modelData.id
                        width: rows.width
                        implicitHeight: 32
                        color: current ? theme.brandSoft : rowHover.hovered && modelData.openable ? theme.surface : "transparent"

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 12
                            anchors.rightMargin: 12
                            spacing: 8

                            StatusGlyph {
                                objectName: "executionGlyph"
                                kind: runRow.modelData.status
                                size: 14
                            }
                            Text {
                                Layout.fillWidth: true
                                text: runRow.title
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                font.weight: Font.Medium
                                elide: Text.ElideRight
                            }
                            // The status in words.
                            Text {
                                objectName: "executionStatus"
                                text: wording.statusWord(runRow.modelData.status)
                                color: theme.muted
                                font.pixelSize: theme.textBody
                                font.weight: Font.Medium
                            }
                            Text {
                                Layout.maximumWidth: Math.round(70 * theme.textScale)
                                text: runRow.modelData.projectName
                                color: theme.muted
                                font.pixelSize: theme.textBody
                                elide: Text.ElideRight
                            }
                        }
                        Divider {
                            visible: runRow.index < root.shownRows.length - 1
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.bottom: parent.bottom
                        }
                        HoverHandler {
                            id: rowHover
                            cursorShape: runRow.modelData.openable ? Qt.PointingHandCursor : Qt.ArrowCursor
                        }
                        TapHandler {
                            enabled: runRow.modelData.openable
                            onTapped: workspace.openConversation(runRow.modelData.id, runRow.title)
                        }
                    }
                }
            }
        }
    }
}

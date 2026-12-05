import QtQuick
import QtQuick.Layouts

// The list of files and folders of a Claude Code Session's folder that opens above the
// composer when a word starts with `@` (ticket 276). The state is `fileMentions`'; the
// composer owns the keys and calls picked(index) on a click.
Rectangle {
    id: root

    signal picked(int index)

    objectName: "mentionPopover"
    visible: fileMentions.visible
    width: Math.round(380 * theme.textScale)
    height: Math.min(list.contentHeight, 8 * 28) + head.implicitHeight + 20
    radius: Math.min(8, theme.radius)
    color: theme.surface
    border.width: 1
    border.color: theme.border

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 6
        spacing: 4

        RowLayout {
            id: head

            Layout.fillWidth: true
            Layout.leftMargin: 6
            Layout.rightMargin: 6

            Text {
                Layout.fillWidth: true
                text: fileMentions.loading && list.count === 0 ? qsTr("Reading the folder…") : qsTr("Files of the session's folder")
                color: theme.muted
                font.pixelSize: theme.textBody
                font.weight: Font.Medium
            }
            Text {
                text: "@" + fileMentions.query
                color: theme.muted
                font.family: theme.mono
                font.pixelSize: theme.textBody
                elide: Text.ElideLeft
                Layout.maximumWidth: root.width / 2
            }
        }
        Divider {
            Layout.fillWidth: true
        }
        ListView {
            id: list

            objectName: "mentionList"
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            model: fileMentions.results
            currentIndex: fileMentions.current
            boundsBehavior: Flickable.StopAtBounds
            highlightMoveDuration: 0

            delegate: Rectangle {
                id: option

                required property var modelData
                required property int index

                objectName: "mentionOption_" + index
                width: list.width
                height: 28
                radius: Math.min(4, theme.radius)
                color: index === fileMentions.current || optionHover.hovered ? theme.surfaceAlt : "transparent"

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 8
                    anchors.rightMargin: 8
                    spacing: 8

                    Icon {
                        name: option.modelData.isDir ? "files" : "artifacts"
                        size: 13
                        color: theme.muted
                    }
                    Text {
                        text: option.modelData.name + (option.modelData.isDir ? "/" : "")
                        color: theme.fg
                        font.pixelSize: theme.textLabel
                        elide: Text.ElideRight
                        Layout.maximumWidth: option.width * 0.6
                    }
                    Text {
                        Layout.fillWidth: true
                        text: option.modelData.dir
                        color: theme.muted
                        font.family: theme.mono
                        font.pixelSize: theme.textSmall
                        elide: Text.ElideLeft
                        horizontalAlignment: Text.AlignRight
                    }
                }
                HoverHandler {
                    id: optionHover
                    cursorShape: Qt.PointingHandCursor
                }
                TapHandler {
                    onTapped: root.picked(option.index)
                }
            }

            onCurrentIndexChanged: positionViewAtIndex(currentIndex, ListView.Contain)
        }
    }
}

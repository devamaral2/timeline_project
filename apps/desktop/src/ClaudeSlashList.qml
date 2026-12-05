import QtQuick
import QtQuick.Layouts

// The `/` list above the Claude composer (ticket 275): the commands, skills and agents
// the session announced, filtered by what is typed. The highlight, the filter and
// what a choice does are `chat`'s (claudeSlash, slashMove, slashAccept,
// chooseClaudeCommand); this only draws them. Keys are handled by the composer's text.
Rectangle {
    id: root

    readonly property var slash: chat.claudeSlash
    readonly property var items: slash.items

    objectName: "slashPopover"
    visible: slash.active
    z: 3
    height: slash.loading && items.length === 0 ? 40 : Math.min(list.contentHeight, Math.round(8.5 * 34)) + 12
    radius: Math.min(8, theme.radius)
    color: theme.surface
    border.width: 1
    border.color: theme.border

    function sourceText(item) {
        switch (item.source) {
        case "builtin": return qsTr("Claude Code");
        case "user": return qsTr("User");
        case "project": return qsTr("Project");
        case "plugin": return item.plugin;
        case "claudeAi": return qsTr("claude.ai");
        case "agent": return qsTr("Agent");
        default: return "";
        }
    }

    onItemsChanged: if (list.count > 0) list.positionViewAtIndex(Math.min(slash.index, list.count - 1), ListView.Contain)
    Connections {
        target: chat
        function onComposerChanged() {
            if (root.visible && list.count > 0)
                list.positionViewAtIndex(Math.min(root.slash.index, list.count - 1), ListView.Contain);
        }
    }

    Text {
        objectName: "slashLoading"
        visible: root.slash.loading && root.items.length === 0
        anchors.left: parent.left
        anchors.leftMargin: 14
        anchors.verticalCenter: parent.verticalCenter
        text: qsTr("Loading the commands of this session…")
        color: theme.muted
        font.pixelSize: theme.textBody
    }

    ListView {
        id: list

        objectName: "slashList"
        anchors.fill: parent
        anchors.margins: 6
        clip: true
        visible: root.items.length > 0
        model: root.items
        boundsBehavior: Flickable.StopAtBounds

        delegate: Rectangle {
            id: row

            required property var modelData
            required property int index
            readonly property bool current: index === root.slash.index

            objectName: "slashOption_" + modelData.label
            width: list.width
            height: 34
            radius: Math.min(4, theme.radius)
            color: current ? theme.surfaceAlt : "transparent"

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 8
                spacing: 8

                Text {
                    objectName: "slashLabel"
                    text: row.modelData.label
                    color: theme.fg
                    font.family: theme.mono
                    font.pixelSize: theme.textBody
                    font.weight: Font.Medium
                    Layout.maximumWidth: Math.round(list.width * 0.4)
                    elide: Text.ElideRight
                }
                Text {
                    objectName: "slashHint"
                    visible: row.modelData.argumentHint !== ""
                    text: row.modelData.argumentHint
                    color: theme.muted
                    font.family: theme.mono
                    font.pixelSize: theme.textSmall
                    Layout.maximumWidth: Math.round(list.width * 0.25)
                    elide: Text.ElideRight
                }
                Text {
                    objectName: "slashDescription"
                    Layout.fillWidth: true
                    text: row.modelData.description
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                    elide: Text.ElideRight
                    maximumLineCount: 1
                }
                Text {
                    text: root.sourceText(row.modelData)
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                }
            }
            HoverHandler {
                cursorShape: Qt.PointingHandCursor
            }
            TapHandler {
                onTapped: chat.chooseClaudeCommand(row.modelData.label)
            }
        }
    }
}

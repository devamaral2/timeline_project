import QtQuick
import QtQuick.Layouts

// The models of a Claude Code Session (ticket 275), above the composer: the list the
// session announced, the one in use marked. Choosing one is `chat.chooseClaudeModel`.
Rectangle {
    id: root

    signal chosen

    readonly property var info: chat.claudeModelInfo

    objectName: "claudeModelMenu"
    height: info.models.length === 0 ? 40 : Math.min(list.contentHeight, 250) + 12
    radius: Math.min(8, theme.radius)
    color: theme.surface
    border.width: 1
    border.color: theme.border

    Text {
        objectName: "claudeModelLoading"
        visible: root.info.models.length === 0
        anchors.left: parent.left
        anchors.leftMargin: 14
        anchors.verticalCenter: parent.verticalCenter
        text: qsTr("Loading the models of this session…")
        color: theme.muted
        font.pixelSize: theme.textBody
    }

    ListView {
        id: list

        objectName: "claudeModelList"
        anchors.fill: parent
        anchors.margins: 6
        clip: true
        model: root.info.models
        boundsBehavior: Flickable.StopAtBounds

        delegate: Rectangle {
            id: choice

            required property var modelData

            objectName: "claudeModelOption_" + modelData.value
            width: list.width
            height: 34
            radius: Math.min(4, theme.radius)
            color: choiceHover.hovered ? theme.surfaceAlt : "transparent"

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 8
                spacing: 8

                Rectangle {
                    Layout.preferredWidth: 6
                    Layout.preferredHeight: 6
                    radius: Math.min(3, theme.radius)
                    color: choice.modelData.current ? theme.brand : "transparent"
                }
                Text {
                    text: choice.modelData.name
                    color: theme.fg
                    font.pixelSize: theme.textLabel
                    elide: Text.ElideRight
                    Layout.maximumWidth: Math.round(list.width * 0.5)
                }
                Text {
                    Layout.fillWidth: true
                    text: choice.modelData.description
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                    elide: Text.ElideRight
                    maximumLineCount: 1
                }
            }
            HoverHandler {
                id: choiceHover
                cursorShape: Qt.PointingHandCursor
            }
            TapHandler {
                onTapped: {
                    const value = choice.modelData.value;
                    root.chosen();
                    chat.chooseClaudeModel(value);
                }
            }
        }
    }
}

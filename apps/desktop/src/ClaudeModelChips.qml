import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The model and effort chips of the Claude composer (ticket 275). Each opens its list
// (`menuRequested`, `effortMenuRequested`): the models, the levels the model supports.
// The session has to run to say which models there are: opening the list starts it.
RowLayout {
    id: root

    readonly property var info: chat.claudeModelInfo

    signal menuRequested
    signal effortMenuRequested

    spacing: 6

    Rectangle {
        id: modelChip
        objectName: "composerClaudeModel"
        activeFocusOnTab: true
        Keys.onReturnPressed: root.menuRequested()
        Keys.onEnterPressed: root.menuRequested()
        Keys.onSpacePressed: root.menuRequested()
        implicitWidth: modelLabel.implicitWidth + 20
        implicitHeight: 28
        radius: Math.min(4, theme.radius)
        color: modelHover.hovered ? theme.hover : "transparent"
        border.width: 1
        border.color: theme.border

        Accessible.role: Accessible.Button
        Accessible.name: modelLabel.text

        Text {
            id: modelLabel
            objectName: "composerClaudeModelText"
            anchors.centerIn: parent
            text: root.info.model.name !== "" ? root.info.model.name : qsTr("Model")
            color: theme.muted
            font.pixelSize: theme.textBody
        }
        HoverHandler {
            id: modelHover
            cursorShape: Qt.PointingHandCursor
        }
        TapHandler {
            onTapped: root.menuRequested()
        }
        FocusRing {
            control: modelChip
            cornerRadius: modelChip.radius
        }
        ToolTip.visible: modelHover.hovered
        ToolTip.text: qsTr("Model of this session (/model)")
        ToolTip.delay: 700
    }

    Rectangle {
        id: effortChip
        objectName: "composerClaudeEffort"
        visible: root.info.efforts.length > 0
        activeFocusOnTab: visible
        Keys.onReturnPressed: root.effortMenuRequested()
        Keys.onEnterPressed: root.effortMenuRequested()
        Keys.onSpacePressed: root.effortMenuRequested()
        implicitWidth: effortLabel.implicitWidth + 20
        implicitHeight: 28
        radius: Math.min(4, theme.radius)
        color: effortHover.hovered ? theme.hover : "transparent"
        border.width: 1
        border.color: theme.border

        Accessible.role: Accessible.Button
        Accessible.name: effortLabel.text

        Text {
            id: effortLabel
            objectName: "composerClaudeEffortText"
            anchors.centerIn: parent
            text: root.info.effort !== "" ? qsTr("Effort: %1").arg(root.info.effort) : qsTr("Effort")
            color: theme.muted
            font.pixelSize: theme.textBody
        }
        HoverHandler {
            id: effortHover
            cursorShape: Qt.PointingHandCursor
        }
        TapHandler {
            onTapped: root.effortMenuRequested()
        }
        FocusRing {
            control: effortChip
            cornerRadius: effortChip.radius
        }
        ToolTip.visible: effortHover.hovered
        ToolTip.text: qsTr("Reasoning effort of this session")
        ToolTip.delay: 700
    }
}

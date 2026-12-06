import QtQuick
import QtQuick.Layouts

// The permission mode of a Claude Code Session (ticket 274), a chip beside the model and
// effort chips of the composer: how much Claude may do without asking. It offers the
// three modes of the app (never the one that skips every permission) and applies to the whole
// session. A mode the CLI reports that is not offered (the user's own settings) is shown as it is.
Rectangle {
    id: chip

    readonly property string mode: chat.activeClaude.permissionMode !== undefined ? chat.activeClaude.permissionMode : "default"
    property bool open: false
    readonly property var modes: [
        {"id": "default", "name": qsTr("Default"), "hint": qsTr("Asks before editing files or running commands")},
        {"id": "acceptEdits", "name": qsTr("Accept edits"), "hint": qsTr("Edits files without asking; commands still ask")},
        {"id": "plan", "name": qsTr("Plan"), "hint": qsTr("Reads and plans, and changes nothing until you approve")}
    ]
    readonly property string modeName: {
        for (const entry of modes)
            if (entry.id === mode)
                return entry.name;
        return mode;
    }

    // The mode list closes when another tab comes to the front (not on every line of a streaming turn).
    readonly property string frontKey: chat.activeKey
    onFrontKeyChanged: open = false

    objectName: "composerMode"
    implicitWidth: modeRow.implicitWidth + 20
    implicitHeight: 28
    radius: Math.min(4, theme.radius)
    color: chipHover.hovered || open ? theme.hover : "transparent"
    border.width: 1
    border.color: theme.border

    activeFocusOnTab: true
    Keys.onReturnPressed: chip.open = !chip.open
    Keys.onEnterPressed: chip.open = !chip.open
    Keys.onSpacePressed: chip.open = !chip.open

    Accessible.role: Accessible.Button
    Accessible.name: qsTr("Permission mode: %1").arg(modeName)

    RowLayout {
        id: modeRow
        anchors.centerIn: parent
        spacing: 6

        StatusDot {
            tone: chip.mode === "plan" ? theme.routine : chip.mode === "acceptEdits" ? theme.warning : theme.muted
        }
        Text {
            objectName: "composerModeLabel"
            text: chip.modeName
            color: theme.muted
            font.pixelSize: theme.textBody
        }
    }
    HoverHandler {
        id: chipHover
        cursorShape: Qt.PointingHandCursor
    }
    TapHandler {
        onTapped: chip.open = !chip.open
    }
    FocusRing {
        control: chip
        cornerRadius: chip.radius
    }

    Rectangle {
        id: popover

        objectName: "composerModePopover"
        visible: chip.open
        z: 3
        x: 0
        y: -height - 8
        width: Math.round(300 * theme.textScale)
        height: modeColumn.implicitHeight + 12
        radius: Math.min(8, theme.radius)
        color: theme.surface
        border.width: 1
        border.color: theme.border

        Column {
            id: modeColumn
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: 6

            Repeater {
                model: chip.modes

                Rectangle {
                    id: choice

                    required property var modelData
                    readonly property bool current: modelData.id === chip.mode

                    objectName: "composerModeOption_" + modelData.id
                    width: modeColumn.width
                    height: choiceColumn.implicitHeight + 12
                    radius: Math.min(4, theme.radius)
                    color: choiceHover.hovered ? theme.surfaceAlt : "transparent"

                    function pick() {
                        chat.setClaudePermissionMode(choice.modelData.id);
                        chip.open = false;
                    }

                    activeFocusOnTab: true
                    Keys.onReturnPressed: pick()
                    Keys.onEnterPressed: pick()
                    Keys.onSpacePressed: pick()

                    Accessible.role: Accessible.Button
                    Accessible.name: modelData.name

                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 8

                        StatusDot {
                            tone: choice.current ? theme.brand : "transparent"
                        }
                        ColumnLayout {
                            id: choiceColumn
                            Layout.fillWidth: true
                            spacing: 1

                            Text {
                                Layout.fillWidth: true
                                text: choice.modelData.name
                                color: theme.fg
                                font.pixelSize: theme.textLabel
                                elide: Text.ElideRight
                            }
                            Text {
                                Layout.fillWidth: true
                                text: choice.modelData.hint
                                color: theme.muted
                                font.pixelSize: theme.textSmall
                                wrapMode: Text.Wrap
                            }
                        }
                    }
                    HoverHandler {
                        id: choiceHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: choice.pick()
                    }
                    FocusRing {
                        control: choice
                        cornerRadius: choice.radius
                    }
                }
            }
        }
    }
}

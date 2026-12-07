import QtQuick
import QtQuick.Layouts

// Closing a Claude Code Session's tab, or the app, while a turn is running ends
// the process and with it the turn: this asks first. State is `chat.closeConfirm`
// ({kind: "tab" | "app", title, count}); the answers are chat.confirmClose() and
// chat.dismissClose() (Esc does the latter).
Rectangle {
    id: root

    readonly property var ask: chat.closeConfirm
    readonly property bool forApp: ask.kind === "app"

    objectName: "closeConfirm"
    visible: ask.kind !== undefined
    color: theme.scrim

    MouseArea {
        anchors.fill: parent
        onClicked: chat.dismissClose()
    }

    Rectangle {
        anchors.centerIn: parent
        width: Math.min(Math.round(420 * theme.textScale), parent.width - 32)
        implicitHeight: card.implicitHeight + 40
        height: implicitHeight
        radius: Math.min(14, theme.radius)
        color: theme.surface
        border.width: 1
        border.color: theme.border

        // Swallows clicks, so only the dimmed area dismisses it.
        MouseArea {
            anchors.fill: parent
        }

        ColumnLayout {
            id: card
            anchors.fill: parent
            anchors.margins: 20
            spacing: 12

            Text {
                objectName: "closeConfirmTitle"
                Layout.fillWidth: true
                text: root.forApp ? qsTr("Quit Candeia?") : qsTr("Close this tab?")
                color: theme.fg
                font.pixelSize: theme.textTitle
                font.weight: Font.Medium
            }
            Text {
                objectName: "closeConfirmBody"
                Layout.fillWidth: true
                text: root.forApp
                      ? (root.ask.count === 1 ? qsTr("A Claude Code Session is still working. Quitting stops its turn; the session stays saved.")
                                              : qsTr("%1 Claude Code Sessions are still working. Quitting stops their turns; the sessions stay saved.").arg(root.ask.count))
                      : qsTr("%1 is still working. Closing the tab stops the turn; the session stays saved and can be resumed later.").arg(root.ask.title || qsTr("New chat task"))
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }
            RowLayout {
                Layout.fillWidth: true
                spacing: 8

                Item {
                    Layout.fillWidth: true
                }
                Rectangle {
                    objectName: "closeConfirmKeep"
                    implicitWidth: keepLabel.implicitWidth + 24
                    implicitHeight: 30
                    radius: Math.min(4, theme.radius)
                    color: keepHover.hovered ? theme.hover : "transparent"
                    border.width: 1
                    border.color: theme.border

                    Accessible.role: Accessible.Button
                    Accessible.name: keepLabel.text

                    Text {
                        id: keepLabel
                        anchors.centerIn: parent
                        text: qsTr("Keep working")
                        color: theme.fg
                        font.pixelSize: theme.textBody
                    }
                    HoverHandler {
                        id: keepHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.dismissClose()
                    }
                }
                Rectangle {
                    objectName: "closeConfirmStop"
                    implicitWidth: stopLabel.implicitWidth + 24
                    implicitHeight: 30
                    radius: Math.min(4, theme.radius)
                    color: theme.destructive

                    Accessible.role: Accessible.Button
                    Accessible.name: stopLabel.text

                    Text {
                        id: stopLabel
                        anchors.centerIn: parent
                        text: root.forApp ? qsTr("Stop and quit") : qsTr("Stop and close")
                        color: theme.primaryFg
                        font.pixelSize: theme.textBody
                        font.weight: Font.Medium
                    }
                    HoverHandler {
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: chat.confirmClose()
                    }
                }
            }
        }
    }
}

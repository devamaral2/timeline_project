import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The preview address of the worktree in front: whether it answers (an HTTP
// probe), and the actions on it: reload the check, copy the address, open it
// in the system browser, widen the panel over the chat. The page is not
// embedded in this window (see decisions-266.md), so this is a status card.
Item {
    id: root

    objectName: "browserPanel"

    property bool copied: false
    readonly property color stateColor: preview.state === "reachable" ? theme.brand
        : preview.state === "unreachable" ? theme.destructive : theme.muted
    readonly property string stateTitle: {
        switch (preview.state) {
        case "reachable":
            return qsTr("The preview is answering");
        case "unreachable":
            return qsTr("The preview is not answering");
        case "checking":
            return qsTr("Checking the preview…");
        }
        return qsTr("No preview address for this worktree");
    }
    readonly property string stateHint: {
        switch (preview.state) {
        case "reachable":
            return qsTr("Open it in your browser: the page is not embedded in this window.");
        case "unreachable":
            return qsTr("The dev servers of this worktree look stopped. Check the Worktree panel, then reload.");
        case "none":
            return qsTr("A worktree gets an address from the WORKTREE_SLUG in its .env.local.");
        }
        return "";
    }

    Component.onCompleted: preview.reload()

    Timer {
        id: copiedTimer
        interval: 1500
        onTriggered: root.copied = false
    }

    WorktreeEmpty {
        objectName: "browserUnavailable"
        anchors.fill: parent
        icon: "browser"
        visible: !worktree.available && !worktree.loading
    }

    Flickable {
        anchors.fill: parent
        visible: worktree.available
        clip: true
        contentWidth: width
        contentHeight: column.implicitHeight + 32
        interactive: contentHeight > height
        ScrollBar.vertical: ScrollBar {
        }

        ColumnLayout {
            id: column

            x: Math.max(16, (parent.width - width) / 2)
            y: 16
            width: Math.min(560, parent.width - 32)
            spacing: 12

            // The address, with the state of the probe.
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: 32
                radius: Math.min(4, theme.radius)
                color: theme.bg
                border.width: 1
                border.color: theme.border

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    spacing: 8

                    Label {
                        objectName: "browserUrl"
                        Layout.fillWidth: true
                        text: preview.url !== "" ? preview.url : "—"
                        color: preview.url !== "" ? theme.fg : theme.muted
                        font.family: "monospace"
                        font.pixelSize: 12
                        elide: Text.ElideMiddle
                    }
                    Rectangle {
                        implicitWidth: 8
                        implicitHeight: 8
                        radius: 4
                        color: root.stateColor
                    }
                }
            }

            Flow {
                Layout.fillWidth: true
                spacing: 6

                PanelButton {
                    objectName: "browserReload"
                    enabled: preview.url !== ""
                    text: qsTr("Reload")
                    onClicked: preview.reload()
                }
                PanelButton {
                    objectName: "browserCopy"
                    enabled: preview.url !== ""
                    text: root.copied ? qsTr("Copied") : qsTr("Copy address")
                    onClicked: {
                        if (preview.copyAddress()) {
                            root.copied = true;
                            copiedTimer.restart();
                        }
                    }
                }
                PanelButton {
                    objectName: "browserOpen"
                    primary: true
                    enabled: preview.url !== ""
                    text: qsTr("Open in browser")
                    onClicked: preview.openExternal()
                }
                PanelButton {
                    objectName: "browserWidth"
                    text: workspace.drawerExpanded ? qsTr("Narrow panel") : qsTr("Widen panel")
                    onClicked: workspace.toggleDrawerExpanded()
                }
            }

            // The state, as a card.
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: card.implicitHeight + 40
                radius: Math.min(6, theme.radius)
                color: theme.bg
                border.width: 1
                border.color: theme.border

                ColumnLayout {
                    id: card
                    anchors.fill: parent
                    anchors.margins: 20
                    spacing: 10

                    Icon {
                        Layout.alignment: Qt.AlignHCenter
                        name: "browser"
                        size: 24
                        color: root.stateColor
                    }
                    Label {
                        objectName: "browserState"
                        Layout.fillWidth: true
                        horizontalAlignment: Text.AlignHCenter
                        wrapMode: Text.Wrap
                        text: root.stateTitle
                        color: theme.fg
                        font.pixelSize: 14
                        font.weight: Font.DemiBold
                    }
                    Label {
                        objectName: "browserHint"
                        Layout.fillWidth: true
                        horizontalAlignment: Text.AlignHCenter
                        wrapMode: Text.Wrap
                        visible: text !== ""
                        text: root.stateHint
                        color: theme.muted
                        font.pixelSize: 12
                    }
                }
            }
        }
    }
}

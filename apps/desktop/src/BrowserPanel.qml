import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The preview address of the worktree in front: whether it answers (an HTTP
// probe), and the actions on it: reload, copy the address, open it in the
// system browser, widen the panel over the chat. Under the card the page itself
// shows in BrowserWebView.qml when Qt WebEngine is running (preview.embedAvailable:
// a real window, not --demo or offscreen); the loader keeps that import unresolved
// otherwise, and the card is then all the panel has (see decisions-266.md).
Item {
    id: root

    objectName: "browserPanel"

    property bool copied: false
    // The BrowserWebView, when there is one (a var: its type needs WebEngine).
    readonly property var page: webLoader.item
    // The page is shown under the card.
    readonly property bool embedded: webLoader.active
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
            return root.embedded ? "" : qsTr("Open it in your browser: the page is not embedded in this window.");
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
        id: statusArea

        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        // Alone it fills the panel; over a page it takes what the card needs,
        // at most 40% of the panel.
        height: root.embedded ? Math.min(contentHeight, Math.max(96, root.height * 0.4)) : root.height
        visible: worktree.available
        clip: true
        contentWidth: width
        contentHeight: column.implicitHeight + (root.embedded ? 16 : 32)
        interactive: contentHeight > height
        ScrollBar.vertical: ScrollBar {
        }

        ColumnLayout {
            id: column

            x: Math.max(16, (parent.width - width) / 2)
            y: root.embedded ? 8 : 16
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
                        font.family: theme.mono
                        font.pixelSize: theme.textBody
                        elide: Text.ElideMiddle
                    }
                    Rectangle {
                        implicitWidth: 8
                        implicitHeight: 8
                        radius: Math.min(4, theme.radius)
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
                    onClicked: {
                        preview.reload();
                        if (root.page)
                            root.page.reload();
                    }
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
                implicitHeight: card.implicitHeight + (root.embedded ? 20 : 40)
                radius: Math.min(6, theme.radius)
                color: theme.bg
                border.width: 1
                border.color: theme.border

                ColumnLayout {
                    id: card
                    anchors.fill: parent
                    anchors.margins: root.embedded ? 10 : 20
                    spacing: 10

                    Icon {
                        Layout.alignment: Qt.AlignHCenter
                        visible: !root.embedded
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
                        font.pixelSize: theme.textTitle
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
                        font.pixelSize: theme.textBody
                    }
                }
            }
        }
    }

    // The page, under the card. Active only with Qt WebEngine running, a worktree
    // and an address; the panel itself exists only while it is open.
    Loader {
        id: webLoader

        objectName: "browserWebLoader"
        anchors.top: statusArea.bottom
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        active: preview.embedAvailable && worktree.available && preview.url !== ""
        source: "BrowserWebView.qml"
    }
}

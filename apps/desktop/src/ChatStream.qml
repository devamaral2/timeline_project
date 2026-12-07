import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The conversation in front: its turns, oldest first, following the newest
// while the reader is at the end. An empty tab shows a quiet welcome. There is
// no status bar above it.
Item {
    id: root

    objectName: "chatStream"

    // Follow the end of the conversation until the reader scrolls away.
    property bool stick: true
    readonly property string frontKey: chat.activeKey
    readonly property bool claude: chat.activeKind === "claude"
    onFrontKeyChanged: stick = true

    ColumnLayout {
        objectName: "chatWelcome"
        visible: list.count === 0
        anchors.centerIn: parent
        width: Math.min(parent.width - 48, 440)
        spacing: 12

        BraidEmblem {
            Layout.alignment: Qt.AlignHCenter
            size: 52
        }
        Label {
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            text: root.claude ? qsTr("Claude Code Session") : qsTr("New chat task")
            color: theme.fg
            font.pixelSize: theme.textHero
        }
        Label {
            objectName: "chatWelcomeText"
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.Wrap
            text: root.claude ? (chat.activeLoading ? qsTr("Reading the session…") : qsTr("No messages in this session yet"))
                  : chat.activeLoading ? qsTr("Loading the conversation…")
                                       : qsTr("Pick a task on the left, or press %1 to start a new one").arg("Alt+T")
            color: theme.muted
            font.pixelSize: theme.textLabel
        }
    }

    ListView {
        id: list

        objectName: "turnList"
        anchors.fill: parent
        model: chat.turnsModel
        clip: true
        spacing: 24
        topMargin: 24
        bottomMargin: 24
        boundsBehavior: Flickable.StopAtBounds

        onCountChanged: root.stick = true
        onContentHeightChanged: if (root.stick) Qt.callLater(positionViewAtEnd)
        onMovementEnded: root.stick = atYEnd

        delegate: TurnView {}

        ScrollBar.vertical: ScrollBar {}
    }
}

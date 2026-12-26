import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// One thread in the list, in two lines like the web's card: the title with the status
// of the last run in words and its symbol at the edge (StatusGlyph), then the project, the program of a
// local chat and when it last moved. A thread that waits to be activated has the words only. Under the pointer (or with the keyboard on it) the place of the date
// turns into the button that puts the thread in another situation (SituationMenu); a thread with a
// schedule that stands has none, since the server moves it. `row` is a ThreadList row; a click opens the
// conversation in a tab and does nothing on a thread that has none.
Rectangle {
    id: root

    property var row
    property bool divider: false // a line above it

    readonly property string rowId: row ? row.id : ""
    readonly property bool openable: row ? row.openable : false
    readonly property bool changeable: row ? !row.scheduled : false
    readonly property bool current: openable && workspace.activeConversationId === rowId
    readonly property bool menuOpen: rowId !== "" && workspace.situationMenuThread === rowId
    readonly property string title: wording.threadTitle(row)

    Wording {
        id: wording
    }

    objectName: "threadRow-" + rowId
    implicitHeight: content.implicitHeight + 22
    color: current ? theme.surfaceAlt : hover.hovered || menuOpen ? theme.surface : "transparent"

    Accessible.role: openable ? Accessible.Button : Accessible.ListItem
    Accessible.name: title

    ColumnLayout {
        id: content
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
        anchors.rightMargin: 12
        anchors.topMargin: 11
        spacing: 5

        RowLayout {
            Layout.fillWidth: true
            spacing: 10

            Text {
                id: titleText
                objectName: "threadTitle"
                Layout.fillWidth: true
                text: root.title
                color: theme.fg
                font.pixelSize: theme.textTitle
                elide: Text.ElideRight
            }
            Text {
                id: statusText
                objectName: "threadStatus"
                readonly property string status: root.row ? root.row.status : ""
                readonly property bool activation: root.row ? root.row.awaitingActivation : false

                visible: text !== ""
                text: activation ? qsTr("Awaiting activation")
                      : status === "" && root.row && root.row.scheduled ? qsTr("Scheduled") : wording.statusWord(status)
                color: status === "failed" ? theme.destructive
                       : activation || status === "waiting" || status === "interrupted" ? theme.warning : theme.muted
                font.pixelSize: theme.textSmall
            }
            StatusGlyph {
                objectName: "threadStatusGlyph"
                Layout.leftMargin: -4
                visible: statusText.visible && !statusText.activation && isStatus
                kind: statusText.status !== "" ? statusText.status : "scheduled"
                size: 18
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            ProjectMark {
                objectName: "threadProject"
                visible: projectName !== ""
                Layout.fillWidth: true
                Layout.maximumWidth: implicitWidth
                projectName: root.row ? root.row.projectName : ""
                glyph: root.row ? root.row.projectGlyph : ""
                hue: root.row ? root.row.projectHue : -1
                size: 14
                nameSize: theme.textSmall
                nameBold: false
                nameColor: theme.muted
                spacing: 6
            }
            // The program of a computer that answers a local chat.
            Text {
                objectName: "threadProgram"
                visible: text !== ""
                Layout.fillWidth: true
                Layout.maximumWidth: implicitWidth
                text: root.row && root.row.program !== "" ? chat.programLabel(root.row.program) : ""
                color: theme.muted
                font.pixelSize: theme.textSmall
                elide: Text.ElideRight
            }
            Item {
                Layout.fillWidth: true
                Layout.preferredWidth: 0
            }
            // The date and the button share one place, so nothing moves when the button shows.
            Item {
                implicitWidth: Math.max(date.implicitWidth, button.width)
                implicitHeight: 20

                Text {
                    id: date
                    objectName: "threadWhen"
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    opacity: button.shown ? 0 : 1
                    text: root.row ? wording.moment(root.row.when) : ""
                    color: theme.muted
                    font.pixelSize: theme.textSmall
                }
                Rectangle {
                    id: button

                    readonly property bool shown: root.changeable && (hover.hovered || activeFocus || root.menuOpen)

                    objectName: "threadSituation-" + root.rowId
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    visible: root.changeable
                    opacity: shown ? 1 : 0
                    width: 26
                    height: 22
                    radius: theme.corners[4]
                    color: buttonHover.hovered || root.menuOpen ? theme.hover : "transparent"
                    border.width: 1
                    border.color: theme.border

                    function openMenu() {
                        const place = button.mapToItem(null, 0, 0);
                        workspace.openSituationMenu(root.rowId, Qt.rect(place.x, place.y, button.width, button.height));
                    }

                    activeFocusOnTab: true
                    Keys.onReturnPressed: openMenu()
                    Keys.onEnterPressed: openMenu()
                    Keys.onSpacePressed: openMenu()

                    Accessible.role: Accessible.ButtonMenu
                    Accessible.name: qsTr("Change the situation of “%1”").arg(root.title)

                    Icon {
                        anchors.centerIn: parent
                        name: root.row ? root.row.situation : ""
                        size: 14
                        color: buttonHover.hovered || root.menuOpen ? theme.fg : theme.muted
                    }
                    HoverHandler {
                        id: buttonHover
                        enabled: button.shown
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        enabled: button.shown
                        gesturePolicy: TapHandler.ReleaseWithinBounds // the card under it does not get the tap
                        onTapped: button.openMenu()
                    }
                    FocusRing {
                        control: button
                        cornerRadius: button.radius
                    }
                    ToolTip.visible: buttonHover.hovered && !root.menuOpen
                    ToolTip.text: qsTr("Change the situation")
                    ToolTip.delay: 700
                }
            }
        }
    }

    Divider {
        visible: root.divider
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 12
    }

    HoverHandler {
        id: hover
        cursorShape: root.openable ? Qt.PointingHandCursor : Qt.ArrowCursor
    }
    TapHandler {
        // A run or a routine has no conversation to open.
        enabled: root.openable
        onTapped: workspace.openConversation(root.rowId, root.title)
    }
    ToolTip.visible: hover.hovered && !buttonHover.hovered && !menuOpen && titleText.truncated
    ToolTip.text: title
    ToolTip.delay: 700
}

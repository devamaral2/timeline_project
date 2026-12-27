import QtQuick
import QtQuick.Layouts
import QtQuick.Window

// The choice of a thread's situation, opened by the button of its card (ThreadRow) and drawn over the whole
// window, beside that button. Which thread, and where, is the Workspace's; a choice goes to `threads`. It closes on a
// choice, on Esc (Workspace::escape), on a press anywhere else, when the list scrolls and when the thread
// can no longer change.
Item {
    id: root

    objectName: "situationMenu"

    readonly property string threadId: workspace.situationMenuThread
    readonly property rect button: workspace.situationMenuAnchor
    property string current: ""
    property Item focusBefore: null

    visible: threadId !== ""

    Wording {
        id: wording
    }

    function follow() {
        if (threadId === "")
            return;
        current = threads.changeableSituation(threadId);
        if (current === "")
            workspace.closeSituationMenu();
    }
    function pick(situation) {
        const id = threadId;
        workspace.closeSituationMenu();
        threads.setSituation(id, situation);
    }
    function focusOption(index) {
        const option = options.itemAt((index + options.count) % options.count);
        if (option)
            option.forceActiveFocus();
    }

    onThreadIdChanged: {
        if (threadId === "") {
            // Back to where the keyboard was (nothing, when the card was drawn again meanwhile).
            if (focusBefore)
                focusBefore.forceActiveFocus();
            focusBefore = null;
            return;
        }
        focusBefore = Window.activeFocusItem;
        follow();
        focusOption(threads.choices().indexOf(current));
    }
    onWidthChanged: workspace.closeSituationMenu()
    onHeightChanged: workspace.closeSituationMenu()

    Connections {
        target: threads
        function onRowsChanged() {
            root.follow();
        }
        function onRunsChanged() {
            root.follow();
        }
    }

    MouseArea {
        anchors.fill: parent
        acceptedButtons: Qt.AllButtons
        // On the release: a backdrop that goes away during the press leaves it to the card behind.
        onReleased: workspace.closeSituationMenu()
    }

    Rectangle {
        id: card

        readonly property real below: root.button.y + root.button.height + 4

        objectName: "situationMenuCard"
        width: Math.round(196 * theme.textScale)
        height: column.implicitHeight + 12
        x: Math.max(8, Math.min(root.button.x + root.button.width - width, root.width - width - 8))
        y: below + height <= root.height - 8 ? below : Math.max(8, root.button.y - 4 - height)
        radius: theme.corners[8]
        color: theme.surface
        border.width: 1
        border.color: theme.border

        Column {
            id: column
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: 6

            Text {
                leftPadding: 8
                topPadding: 4
                bottomPadding: 6
                text: qsTr("Situation")
                color: theme.muted
                font.pixelSize: theme.textSmall
            }
            Repeater {
                id: options
                model: threads.choices()

                Rectangle {
                    id: option

                    required property string modelData
                    required property int index
                    readonly property bool chosen: modelData === root.current

                    objectName: "situationOption-" + modelData
                    width: column.width
                    height: Math.round(30 * theme.textScale)
                    radius: theme.corners[4]
                    color: optionHover.hovered ? theme.surfaceAlt : "transparent"

                    activeFocusOnTab: true
                    Keys.onReturnPressed: root.pick(modelData)
                    Keys.onEnterPressed: root.pick(modelData)
                    Keys.onSpacePressed: root.pick(modelData)
                    Keys.onDownPressed: root.focusOption(index + 1)
                    Keys.onUpPressed: root.focusOption(index - 1)

                    Accessible.role: Accessible.MenuItem
                    Accessible.name: wording.situationName(modelData)
                    Accessible.checkable: true
                    Accessible.checked: chosen

                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 10
                        spacing: 10

                        Icon {
                            name: option.modelData
                            size: 15
                            color: option.chosen ? theme.brandText : theme.muted
                        }
                        Text {
                            Layout.fillWidth: true
                            text: wording.situationName(option.modelData)
                            color: theme.fg
                            font.pixelSize: theme.textLabel
                            elide: Text.ElideRight
                        }
                        StatusDot {
                            visible: option.chosen
                        }
                    }
                    HoverHandler {
                        id: optionHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        gesturePolicy: TapHandler.ReleaseWithinBounds
                        onTapped: root.pick(option.modelData)
                    }
                    FocusRing {
                        control: option
                        cornerRadius: option.radius
                    }
                }
            }
        }
    }
}

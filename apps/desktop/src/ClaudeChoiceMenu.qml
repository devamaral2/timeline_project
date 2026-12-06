import QtQuick
import QtQuick.Layouts

// A list of choices above the Claude composer (the models, the effort levels): rows of
// `{value, name, description, current}`, the one in use marked. Picking a row emits
// `picked(value)`. With no rows it says `emptyText` (the session has not announced them yet).
// The objectNames of the parts are made from `kind`: `claude<Kind>Menu`, `...List`, `...Loading`,
// `...Option_<value>` are set by the wrappers through `listName`, `loadingName` and `optionPrefix`.
// The keyboard: the list takes it when it opens (on the row in use, scrolled into view), Up and
// Down move between the rows (the list scrolls to the one they reach), Return, Enter and Space pick
// the one it is on. A screen reader's "press" picks a row too.
Rectangle {
    id: root

    property var choices: []
    property string emptyText
    property string listName
    property string loadingName
    property string optionPrefix
    signal picked(string value)

    // The menu has just opened and the keyboard has not been given to a row yet: the rows may
    // arrive after it (the session announces them later). Once a row has it, or the user went
    // elsewhere, a new list of choices leaves the keyboard where it is (typing in the composer
    // goes on while the session reports).
    property bool wantsFocus: false

    // The keyboard goes to the row at `at`, scrolled into view first: a row outside the part
    // the list draws does not exist yet (`itemAtIndex` is null for it).
    function focusIndex(at) {
        if (at < 0 || at >= choices.length)
            return false;
        list.positionViewAtIndex(at, ListView.Contain);
        const row = list.itemAtIndex(at);
        if (!row)
            return false;
        row.forceActiveFocus(Qt.TabFocusReason);
        return true;
    }

    // The keyboard goes to the row in use (the first when none is), unless it is already in the list.
    function focusRow() {
        if (!wantsFocus)
            return;
        let focused = Window.window ? Window.window.activeFocusItem : null;
        while (focused) {
            if (focused === root) {
                wantsFocus = false;
                return;
            }
            focused = focused.parent;
        }
        let at = 0;
        for (let i = 0; i < choices.length; ++i)
            if (choices[i].current)
                at = i;
        if (focusIndex(at))
            wantsFocus = false;
    }
    onVisibleChanged: {
        wantsFocus = visible;
        if (visible)
            Qt.callLater(focusRow);
    }
    onChoicesChanged: if (visible && wantsFocus) Qt.callLater(focusRow)

    height: choices.length === 0 ? 40 : Math.min(list.contentHeight, 250) + 12
    radius: Math.min(8, theme.radius)
    color: theme.surface
    border.width: 1
    border.color: theme.border

    Text {
        objectName: root.loadingName
        visible: root.choices.length === 0
        anchors.left: parent.left
        anchors.leftMargin: 14
        anchors.verticalCenter: parent.verticalCenter
        text: root.emptyText
        color: theme.muted
        font.pixelSize: theme.textBody
    }

    ListView {
        id: list

        objectName: root.listName
        anchors.fill: parent
        anchors.margins: 6
        clip: true
        model: root.choices
        boundsBehavior: Flickable.StopAtBounds

        delegate: Rectangle {
            id: choice

            required property var modelData
            required property int index

            objectName: root.optionPrefix + modelData.value
            width: list.width
            height: 34
            radius: Math.min(4, theme.radius)
            color: choiceHover.hovered ? theme.surfaceAlt : "transparent"

            activeFocusOnTab: true
            Keys.onReturnPressed: root.picked(choice.modelData.value)
            Keys.onEnterPressed: root.picked(choice.modelData.value)
            Keys.onSpacePressed: root.picked(choice.modelData.value)
            Keys.onDownPressed: root.focusIndex(choice.index + 1)
            Keys.onUpPressed: root.focusIndex(choice.index - 1)

            Accessible.role: Accessible.Button
            Accessible.name: choice.modelData.name
            Accessible.onPressAction: root.picked(choice.modelData.value)

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 8
                spacing: 8

                StatusDot {
                    tone: choice.modelData.current ? theme.brand : "transparent"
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
                onTapped: root.picked(choice.modelData.value)
            }
            FocusRing {
                control: choice
                cornerRadius: choice.radius
            }
        }
    }
}

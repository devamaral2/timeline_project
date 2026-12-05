import QtQuick

// A one-line text field in the design's style: an outlined box, its own
// placeholder (Material's would float as a label), a brand outline on focus.
FocusScope {
    id: root

    property alias text: input.text
    property alias echoMode: input.echoMode
    property string placeholder
    property real fieldHeight: 30
    signal accepted

    implicitHeight: fieldHeight
    implicitWidth: 200
    activeFocusOnTab: true

    Rectangle {
        anchors.fill: parent
        radius: Math.min(4, theme.radius)
        color: "transparent"
        border.width: 1
        border.color: root.activeFocus ? theme.brand : theme.input
    }

    Text {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.leftMargin: 10
        anchors.rightMargin: 10
        anchors.verticalCenter: parent.verticalCenter
        visible: input.text === "" && input.preeditText === ""
        text: root.placeholder
        color: theme.muted
        font.pixelSize: theme.textLabel
        elide: Text.ElideRight
    }

    TextInput {
        id: input
        anchors.fill: parent
        anchors.leftMargin: 10
        anchors.rightMargin: 10
        verticalAlignment: TextInput.AlignVCenter
        color: theme.fg
        selectionColor: theme.brandSoft
        selectedTextColor: theme.fg
        font.pixelSize: theme.textLabel
        clip: true
        focus: true
        onAccepted: root.accepted()
    }

    TapHandler {
        onTapped: input.forceActiveFocus()
    }
}

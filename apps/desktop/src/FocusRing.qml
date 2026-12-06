import QtQuick

// The ring a control the keyboard is on draws, in the colour the text fields use for their focus
// (`theme.brand`). Put it inside the control: `FocusRing { control: root; cornerRadius: root.radius }`.
Rectangle {
    id: ring
    objectName: "focusRing"

    required property Item control
    property real cornerRadius: 0
    // How far outside the parent the ring is drawn (a mark that is filled when it is on).
    property real outset: 0

    anchors.fill: parent
    anchors.margins: -outset
    visible: control.activeFocus
    radius: cornerRadius + outset
    color: "transparent"
    border.width: 1
    border.color: theme.brand
}

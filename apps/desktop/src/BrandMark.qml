import QtQuick

// The logo of a company or of a provider, by the name of its mark (brandmarks.h). Whoever shows it says its name.
Item {
    id: root

    property string mark
    property real size: 22
    property color ink: theme.fg

    implicitWidth: size
    implicitHeight: size

    Image {
        anchors.fill: parent
        fillMode: Image.PreserveAspectFit
        sourceSize: Qt.size(Math.ceil(root.size * Screen.devicePixelRatio), Math.ceil(root.size * Screen.devicePixelRatio))
        source: brandMarks.source(root.mark, theme.light, root.ink)
    }
}

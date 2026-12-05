import QtQuick

// A one pixel hairline, horizontal by default.
Rectangle {
    property bool vertical: false
    property color tone: theme.hairline

    color: tone
    implicitWidth: vertical ? 1 : 0
    implicitHeight: vertical ? 0 : 1
}

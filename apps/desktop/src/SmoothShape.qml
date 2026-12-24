import QtQuick
import QtQuick.Shapes

// A Shape with smooth edges on every Qt the app runs on: the curve renderer where it exists
// (Qt 6.6 and later). Linux Mint's Qt 6.4 draws hard edges, and at 100% a thin line between two
// pixels disappears; there the shape is drawn twice as large, multisampled, and shrunk. It does
// not count on a multisampled window: X11 drivers may not give one.
Shape {
    id: root

    readonly property bool curves: "preferredRendererType" in root
    // How much the shape is scaled on the screen, when a parent does it.
    property real zoom: scale

    layer.enabled: !curves
    layer.samples: 4
    layer.smooth: true
    layer.textureSize: Qt.size(Math.max(1, Math.ceil(width * zoom * Screen.devicePixelRatio) * 2),
                               Math.max(1, Math.ceil(height * zoom * Screen.devicePixelRatio) * 2))

    Component.onCompleted: {
        if (curves)
            root.preferredRendererType = Shape.CurveRenderer;
    }
}

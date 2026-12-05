import QtQuick

// The slow breathing of whatever is working (a dot, a tab mark): the opacity of `target` goes
// down and up while `running`, and comes back to full when it stops. The one definition of the
// pulse, shared by PulseDot and the tab strip.
SequentialAnimation {
    id: root

    property Item target

    loops: Animation.Infinite
    onRunningChanged: if (!running && target) target.opacity = 1

    NumberAnimation { target: root.target; property: "opacity"; to: 0.35; duration: 700 }
    NumberAnimation { target: root.target; property: "opacity"; to: 1; duration: 700 }
}

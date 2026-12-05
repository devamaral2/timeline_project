import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The worktree of the conversation in front and the state of its preview
// environment: branch, folder, a picker among the repository's worktrees, the
// preview address, the deploy steps (local checks) and the end of the dev log.
// "Extend" (also the frame's Expand) turns it into the full deploy page: every
// step with its detail beside the whole log. Esc steps back.
Item {
    id: root

    objectName: "worktreePanel"

    readonly property bool wide: workspace.drawerExpanded
    readonly property int recentLines: 8
    property bool pickerOpen: false

    function lastLines(text, count) {
        return text.replace(/\n+$/, "").split("\n").slice(-count).join("\n");
    }
    function stepName(key) {
        switch (key) {
        case "git":
            return qsTr("Git worktree");
        case "modules":
            return qsTr("Dependencies installed");
        case "database":
            return qsTr("Local database");
        case "servers":
            return qsTr("Dev servers running");
        case "preview":
            return qsTr("Preview answering");
        }
        return key;
    }
    readonly property color environmentColor: worktree.environment === "ready" ? theme.brand
        : worktree.environment === "starting" ? theme.warning : theme.muted
    readonly property string environmentLabel: worktree.environment === "ready" ? qsTr("Ready")
        : worktree.environment === "starting" ? qsTr("Starting")
        : worktree.environment === "stopped" ? qsTr("Stopped") : qsTr("Checking…")

    component SmallButton: Rectangle {
        id: button

        property string text
        property bool primary: false
        signal clicked

        implicitWidth: label.implicitWidth + 18
        implicitHeight: 26
        radius: Math.min(4, theme.radius)
        color: primary ? theme.brandSoft : buttonHover.hovered ? theme.surfaceAlt : "transparent"
        border.width: 1
        border.color: primary ? theme.brand : theme.border

        Accessible.role: Accessible.Button
        Accessible.name: text

        Label {
            id: label
            anchors.centerIn: parent
            text: button.text
            color: button.primary ? theme.brand : theme.fg
            font.pixelSize: theme.textBody
            font.weight: button.primary ? Font.Medium : Font.Normal
        }
        HoverHandler {
            id: buttonHover
            cursorShape: Qt.PointingHandCursor
        }
        TapHandler {
            onTapped: button.clicked()
        }
    }

    component SectionTitle: Label {
        color: theme.muted
        font.pixelSize: theme.textSmall
        font.weight: Font.DemiBold
        font.capitalization: Font.AllUppercase
        font.letterSpacing: 0.6
    }

    WorktreeEmpty {
        objectName: "worktreeUnavailable"
        anchors.fill: parent
        visible: !worktree.available && !worktree.loading
    }

    Flickable {
        id: scroller

        anchors.fill: parent
        visible: worktree.available
        clip: true
        contentWidth: width
        contentHeight: Math.max(page.implicitHeight + 32, root.wide ? height : 0)
        interactive: contentHeight > height
        ScrollBar.vertical: ScrollBar {
        }

        GridLayout {
            id: page

            x: 16
            y: 16
            width: scroller.width - 32
            height: root.wide ? scroller.height - 32 : implicitHeight
            columns: root.wide ? 2 : 1
            columnSpacing: 16
            rowSpacing: 16

            ColumnLayout {
                Layout.fillWidth: true
                Layout.preferredWidth: root.wide ? 380 : -1
                Layout.maximumWidth: root.wide ? 460 : -1
                Layout.alignment: Qt.AlignTop
                spacing: 16

                // Branch, folder, status, picker, preview address.
                Rectangle {
                    Layout.fillWidth: true
                    implicitHeight: info.implicitHeight + 24
                    radius: Math.min(6, theme.radius)
                    color: theme.bg
                    border.width: 1
                    border.color: theme.border

                    ColumnLayout {
                        id: info
                        anchors.fill: parent
                        anchors.margins: 12
                        spacing: 8

                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 8
                            Label {
                                objectName: "worktreeBranch"
                                Layout.fillWidth: true
                                text: worktree.branch
                                color: theme.fg
                                font.family: theme.mono
                                font.pixelSize: theme.textLabel
                                font.weight: Font.DemiBold
                                elide: Text.ElideRight
                            }
                            Rectangle {
                                implicitWidth: 8
                                implicitHeight: 8
                                radius: Math.min(4, theme.radius)
                                color: root.environmentColor
                            }
                            Label {
                                objectName: "worktreeStatus"
                                text: root.environmentLabel
                                color: root.environmentColor
                                font.pixelSize: theme.textBody
                            }
                        }
                        Label {
                            objectName: "worktreePath"
                            Layout.fillWidth: true
                            text: worktree.path
                            color: theme.muted
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                            elide: Text.ElideMiddle
                        }

                        Rectangle {
                            objectName: "worktreePicker"
                            Layout.fillWidth: true
                            visible: worktree.worktrees.length > 1
                            implicitHeight: 28
                            radius: Math.min(4, theme.radius)
                            color: pickerHover.hovered ? theme.surfaceAlt : "transparent"
                            border.width: 1
                            border.color: root.pickerOpen ? theme.brand : theme.border

                            Accessible.role: Accessible.Button
                            Accessible.name: qsTr("Switch worktree")

                            RowLayout {
                                anchors.fill: parent
                                anchors.leftMargin: 10
                                anchors.rightMargin: 10
                                Label {
                                    Layout.fillWidth: true
                                    text: qsTr("Worktree: %1").arg(worktree.name)
                                    color: theme.fg
                                    font.pixelSize: theme.textBody
                                    elide: Text.ElideRight
                                }
                                Label {
                                    text: qsTr("%n worktrees", "", worktree.worktrees.length)
                                    color: theme.muted
                                    font.pixelSize: theme.textSmall
                                }
                                Icon {
                                    name: "chevronRight"
                                    size: 11
                                    color: theme.muted
                                    rotation: root.pickerOpen ? -90 : 90
                                }
                            }
                            HoverHandler {
                                id: pickerHover
                                cursorShape: Qt.PointingHandCursor
                            }
                            TapHandler {
                                onTapped: root.pickerOpen = !root.pickerOpen
                            }
                        }
                        ColumnLayout {
                            Layout.fillWidth: true
                            visible: root.pickerOpen && worktree.worktrees.length > 1
                            spacing: 2

                            Repeater {
                                model: worktree.worktrees

                                delegate: Rectangle {
                                    id: choice

                                    required property var modelData

                                    objectName: "worktreeChoice:" + modelData.name
                                    Layout.fillWidth: true
                                    implicitHeight: 28
                                    radius: Math.min(4, theme.radius)
                                    color: modelData.current ? theme.brandSoft : choiceHover.hovered ? theme.surfaceAlt : "transparent"

                                    Accessible.role: Accessible.Button
                                    Accessible.name: modelData.name

                                    RowLayout {
                                        anchors.fill: parent
                                        anchors.leftMargin: 10
                                        anchors.rightMargin: 10
                                        spacing: 8
                                        Label {
                                            text: choice.modelData.name
                                            color: choice.modelData.current ? theme.brand : theme.fg
                                            font.pixelSize: theme.textBody
                                            elide: Text.ElideRight
                                        }
                                        Label {
                                            Layout.fillWidth: true
                                            horizontalAlignment: Text.AlignRight
                                            text: choice.modelData.branch
                                            color: theme.muted
                                            font.family: theme.mono
                                            font.pixelSize: theme.textSmall
                                            elide: Text.ElideRight
                                        }
                                    }
                                    HoverHandler {
                                        id: choiceHover
                                        cursorShape: Qt.PointingHandCursor
                                    }
                                    TapHandler {
                                        onTapped: {
                                            root.pickerOpen = false;
                                            worktree.chooseWorktree(choice.modelData.path);
                                        }
                                    }
                                }
                            }
                        }

                        Divider {
                            Layout.fillWidth: true
                        }
                        Label {
                            objectName: "worktreePreviewUrl"
                            Layout.fillWidth: true
                            text: worktree.previewUrl !== "" ? worktree.previewUrl : qsTr("No preview address for this worktree")
                            color: worktree.previewUrl !== "" ? theme.brand : theme.muted
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                            elide: Text.ElideMiddle
                        }
                        Flow {
                            Layout.fillWidth: true
                            spacing: 6

                            SmallButton {
                                objectName: "worktreeOpenBrowser"
                                visible: worktree.previewUrl !== ""
                                text: qsTr("Open in Browser")
                                onClicked: workspace.openTool("browser")
                            }
                            SmallButton {
                                objectName: "worktreeExtend"
                                primary: true
                                text: root.wide ? qsTr("Collapse page") : qsTr("Extend deploy page")
                                onClicked: workspace.toggleDrawerExpanded()
                            }
                            SmallButton {
                                objectName: "worktreeRefresh"
                                text: qsTr("Refresh")
                                onClicked: worktree.refresh()
                            }
                        }
                    }
                }

                // The deploy steps: local checks of this worktree's environment.
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    SectionTitle {
                        text: qsTr("Deploy pipeline")
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: stepsColumn.implicitHeight
                        radius: Math.min(6, theme.radius)
                        color: theme.bg
                        border.width: 1
                        border.color: theme.border
                        clip: true

                        ColumnLayout {
                            id: stepsColumn
                            anchors.left: parent.left
                            anchors.right: parent.right
                            spacing: 0

                            Repeater {
                                model: worktree.steps

                                delegate: Item {
                                    id: step

                                    required property var modelData
                                    required property int index

                                    objectName: "worktreeStep:" + modelData.key
                                    Layout.fillWidth: true
                                    implicitHeight: 34

                                    Divider {
                                        anchors.left: parent.left
                                        anchors.right: parent.right
                                        visible: step.index > 0
                                    }
                                    RowLayout {
                                        anchors.fill: parent
                                        anchors.leftMargin: 12
                                        anchors.rightMargin: 12
                                        spacing: 8
                                        Label {
                                            text: step.modelData.state === "done" ? "✓" : step.modelData.state === "failed" ? "✗" : "○"
                                            color: step.modelData.state === "done" ? theme.brand
                                                : step.modelData.state === "failed" ? theme.destructive : theme.muted
                                            font.family: theme.mono
                                            font.pixelSize: theme.textBody
                                        }
                                        Label {
                                            text: root.stepName(step.modelData.key)
                                            color: step.modelData.state === "failed" ? theme.muted : theme.fg
                                            font.pixelSize: theme.textBody
                                            elide: Text.ElideRight
                                        }
                                        Label {
                                            Layout.fillWidth: true
                                            horizontalAlignment: Text.AlignRight
                                            text: step.modelData.detail
                                            color: theme.muted
                                            font.family: theme.mono
                                            font.pixelSize: theme.textSmall
                                            elide: Text.ElideMiddle
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Compact: the end of the log under the steps.
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: !root.wide
                    spacing: 8

                    RowLayout {
                        Layout.fillWidth: true

                        SectionTitle {
                            text: qsTr("Recent logs")
                            Layout.fillWidth: true
                        }
                        // The panel keeps only the last 256 KB; this opens the whole file.
                        PanelButton {
                            objectName: "worktreeOpenLog"
                            text: qsTr("Open full log")
                            enabled: worktree.logText !== ""
                            onClicked: worktree.openFullLog()
                        }
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: compactLog.implicitHeight + 20
                        radius: Math.min(6, theme.radius)
                        color: theme.bg
                        border.width: 1
                        border.color: theme.border

                        Label {
                            id: compactLog
                            anchors.fill: parent
                            anchors.margins: 10
                            objectName: root.wide ? "worktreeLogCompact" : "worktreeLog"
                            text: worktree.logText === "" ? qsTr("No log yet.") : root.lastLines(worktree.logText, root.recentLines)
                            color: theme.muted
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                            wrapMode: Text.WrapAnywhere
                            textFormat: Text.PlainText
                        }
                    }
                }
            }

            // Extended: the whole log beside the steps, scrolling by itself.
            ColumnLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                visible: root.wide
                spacing: 8

                RowLayout {
                    Layout.fillWidth: true

                    SectionTitle {
                        text: qsTr("Log")
                        Layout.fillWidth: true
                    }
                    PanelButton {
                        objectName: "worktreeOpenLogWide"
                        text: qsTr("Open full log")
                        enabled: worktree.logText !== ""
                        onClicked: worktree.openFullLog()
                    }
                }
                Rectangle {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    radius: Math.min(6, theme.radius)
                    color: theme.bg
                    border.width: 1
                    border.color: theme.border
                    clip: true

                    Flickable {
                        id: logScroll
                        anchors.fill: parent
                        anchors.margins: 10
                        contentWidth: width
                        contentHeight: fullLog.implicitHeight
                        clip: true
                        ScrollBar.vertical: ScrollBar {
                        }
                        onContentHeightChanged: contentY = Math.max(0, contentHeight - height)

                        Label {
                            id: fullLog
                            objectName: root.wide ? "worktreeLog" : "worktreeLogFull"
                            width: logScroll.width
                            text: worktree.logText === "" ? qsTr("No log yet.") : worktree.logText
                            color: theme.muted
                            font.family: theme.mono
                            font.pixelSize: theme.textBody
                            wrapMode: Text.WrapAnywhere
                            textFormat: Text.PlainText
                        }
                    }
                }
            }
        }
    }
}

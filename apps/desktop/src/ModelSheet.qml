import QtQuick
import QtQuick.Layouts

// The choice of the model, like the web's (`components/model-picker`): the tabs of the providers, the list, the effort, and the search at
// the foot, whose results grow up from it. The button at the top changes whose model it is: the conversation's, the router's or an
// agent's. All state is in `chat.picker`. Main.qml loads it only while it is open.
FocusScope {
    id: root

    objectName: "modelSheet"
    focus: true

    readonly property var picker: chat.picker
    property bool menuOpen: false

    // Esc closes one thing at a time: the menu, the search, the sheet.
    function back() {
        if (menuOpen) {
            menuOpen = false;
        } else if (picker.query !== "") {
            picker.query = "";
        } else if (search.activeFocus) {
            list.forceActiveFocus();
        } else {
            picker.close();
        }
    }
    function reveal(index) {
        if (index < 0)
            return;
        list.forceLayout();
        list.currentIndex = index;
        list.positionViewAtIndex(index, ListView.Center);
    }

    Component.onCompleted: {
        list.forceActiveFocus();
        Qt.callLater(() => reveal(picker.rows.find("chosen", true)));
    }
    Connections {
        target: root.picker
        function onRevealRequested(rowId) {
            Qt.callLater(() => root.reveal(root.picker.rows.find("id", rowId)));
        }
        function onBlockChanged() {
            list.positionViewAtBeginning();
        }
    }

    Rectangle {
        anchors.fill: parent
        color: Qt.alpha(theme.bg, 0.74)

        MouseArea {
            anchors.fill: parent
            onClicked: root.picker.close()
            onWheel: wheel => wheel.accepted = true
        }
    }

    Rectangle {
        id: sheet

        objectName: "modelSheetCard"
        anchors.centerIn: parent
        width: Math.min(Math.round(420 * theme.textScale), parent.width - 32)
        height: Math.min(Math.round(780 * theme.textScale), parent.height - 64)
        radius: theme.corners[14]
        color: theme.surface
        border.width: 1
        border.color: theme.border

        Accessible.role: Accessible.Dialog
        Accessible.name: qsTr("Choice of the model")

        // Swallows clicks, so only the veil closes the sheet.
        MouseArea {
            anchors.fill: parent
        }

        ColumnLayout {
            anchors.fill: parent
            anchors.margins: 1
            spacing: 0

            RowLayout {
                id: header

                Layout.fillWidth: true
                Layout.leftMargin: 20
                Layout.rightMargin: 10
                Layout.topMargin: 16
                Layout.bottomMargin: 10
                spacing: 10

                Rectangle {
                    objectName: "modelTarget"
                    Layout.preferredWidth: 62
                    Layout.preferredHeight: 48
                    radius: theme.corners[14]
                    color: targetHover.hovered || root.menuOpen ? theme.surfaceAlt : "transparent"
                    border.width: 1
                    border.color: theme.input

                    Accessible.role: Accessible.ButtonMenu
                    Accessible.name: qsTr("Change the agent, now: %1").arg(root.picker.target.name || "")

                    Row {
                        anchors.centerIn: parent
                        spacing: 2

                        AgentIcon {
                            icon: root.picker.target.icon || ""
                        }
                        Icon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: "chevronDown"
                            size: 16
                            rotation: root.menuOpen ? 180 : 0
                        }
                    }
                    HoverHandler {
                        id: targetHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        onTapped: root.menuOpen = !root.menuOpen
                    }
                }

                Column {
                    Layout.fillWidth: true
                    spacing: 2

                    Text {
                        objectName: "modelSheetTitle"
                        width: parent.width
                        text: root.picker.target.title || ""
                        textFormat: Text.PlainText
                        color: theme.fg
                        font.family: theme.display
                        font.pixelSize: theme.textHeadline
                        font.weight: Font.Medium
                        elide: Text.ElideRight
                    }
                    RowLayout {
                        width: parent.width
                        spacing: 6

                        BrandMark {
                            visible: !!root.picker.subtitle.mark
                            mark: root.picker.subtitle.mark || ""
                            size: 16
                        }
                        Text {
                            objectName: "modelSheetSubtitle"
                            Layout.maximumWidth: parent.width - connection.implicitWidth - 40
                            text: root.picker.subtitle.name || ""
                            textFormat: Text.PlainText
                            color: theme.fg
                            font.pixelSize: theme.textBody
                            elide: Text.ElideRight
                        }
                        Text {
                            id: connection
                            visible: !!root.picker.subtitle.note
                            text: "· " + (root.picker.subtitle.note || "")
                            textFormat: Text.PlainText
                            color: theme.muted
                            font.pixelSize: theme.textBody
                        }
                        Item {
                            Layout.fillWidth: true
                        }
                    }
                }

                IconButton {
                    objectName: "modelSheetClose"
                    Layout.alignment: Qt.AlignTop
                    icon: "close"
                    iconSize: 16
                    outlined: false
                    tip: qsTr("Close (Esc)")
                    onClicked: root.picker.close()
                }
            }

            Text {
                objectName: "modelSheetError"
                Layout.fillWidth: true
                Layout.leftMargin: 20
                Layout.rightMargin: 20
                Layout.bottomMargin: 8
                visible: root.picker.unsaved
                text: qsTr("Could not save the model. Try again.")
                color: theme.destructive
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }

            // No list: it is being read, it could not be, or there is no provider.
            ColumnLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.margins: 20
                visible: root.picker.status !== "ready"
                spacing: 12

                Text {
                    objectName: "modelSheetStatus"
                    Layout.fillWidth: true
                    text: root.picker.statusText
                    color: theme.muted
                    font.pixelSize: theme.textTitle
                    wrapMode: Text.Wrap
                }
                PanelButton {
                    objectName: "modelSheetRetry"
                    visible: root.picker.status === "error" || root.picker.status === "off"
                    text: qsTr("Try again")
                    onClicked: root.picker.read()
                }
                Item {
                    Layout.fillHeight: true
                }
            }

            ModelStrip {
                Layout.fillWidth: true
                visible: root.picker.status === "ready"
            }

            ListView {
                id: list

                objectName: "modelRows"
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.leftMargin: 12
                Layout.rightMargin: 12
                leftMargin: 8
                rightMargin: 8
                visible: root.picker.status === "ready"
                activeFocusOnTab: true
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                highlightFollowsCurrentItem: false
                // The best result is next to the field.
                verticalLayoutDirection: root.picker.searching ? ListView.BottomToTop : ListView.TopToBottom
                model: root.picker.rows

                function step(by) {
                    let next = currentIndex;
                    do {
                        next += by;
                    } while (next >= 0 && next < count && ["head", "text"].includes(model.data(model.index(next, 0), Qt.UserRole).type));
                    if (next < 0 || next >= count)
                        return;
                    currentIndex = next;
                    positionViewAtIndex(next, ListView.Contain);
                }

                Keys.onUpPressed: step(root.picker.searching ? 1 : -1)
                Keys.onDownPressed: step(root.picker.searching ? -1 : 1)
                Keys.onReturnPressed: if (currentItem) currentItem.pick()
                Keys.onEnterPressed: if (currentItem) currentItem.pick()
                Keys.onSpacePressed: if (currentItem) currentItem.pick()

                delegate: ModelRow {
                    width: ListView.view.width - 16
                }
            }

            ModelEffort {
                Layout.fillWidth: true
                visible: root.picker.status === "ready"
            }

            Divider {
                Layout.fillWidth: true
            }
            Rectangle {
                Layout.fillWidth: true
                Layout.preferredHeight: Math.round(44 * theme.textScale)
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                Layout.topMargin: 8
                Layout.bottomMargin: 16
                visible: root.picker.status === "ready"
                radius: height / 2
                color: "transparent"
                border.width: search.activeFocus ? 2 : 1
                border.color: search.activeFocus ? theme.brand : theme.input

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 14
                    anchors.rightMargin: 8
                    spacing: 10

                    Icon {
                        name: "search"
                        size: 18
                        color: theme.muted
                    }
                    TextInput {
                        id: search

                        objectName: "modelSearch"
                        Layout.fillWidth: true
                        activeFocusOnTab: true
                        clip: true
                        color: theme.fg
                        selectionColor: theme.brandSoft
                        selectedTextColor: theme.fg
                        font.pixelSize: theme.textTitle

                        Accessible.role: Accessible.EditableText
                        Accessible.name: qsTr("Search a model")

                        onTextEdited: root.picker.query = text
                        Keys.onReturnPressed: root.picker.pickFirst()
                        Keys.onEnterPressed: root.picker.pickFirst()
                        Connections {
                            target: root.picker
                            function onQueryChanged() {
                                if (search.text !== root.picker.query)
                                    search.text = root.picker.query;
                            }
                        }

                        Text {
                            visible: search.text === "" && search.preeditText === ""
                            width: parent.width
                            text: qsTr("Search in %n model(s)", "", root.picker.total)
                            color: theme.muted
                            font.pixelSize: theme.textTitle
                            elide: Text.ElideRight
                        }
                    }
                    Text {
                        visible: root.picker.searching
                        text: qsTr("%n model(s)", "", root.picker.found)
                        color: theme.muted
                        font.pixelSize: theme.textBody
                    }
                    IconButton {
                        objectName: "modelSearchClear"
                        visible: root.picker.query !== ""
                        icon: "close"
                        outlined: false
                        iconSize: 14
                        tip: qsTr("Clear the search")
                        onClicked: root.picker.query = ""
                    }
                }
            }
        }

        // The menu of the agents, over the sheet.
        Rectangle {
            visible: root.menuOpen
            anchors.fill: parent
            anchors.topMargin: header.y + header.height + 8
            radius: sheet.radius
            color: Qt.alpha(theme.surface, 0.55)

            MouseArea {
                anchors.fill: parent
                onClicked: root.menuOpen = false
                onWheel: wheel => wheel.accepted = true
            }
        }
        ModelAgentMenu {
            objectName: "modelAgentMenu"
            visible: root.menuOpen
            x: 12
            y: header.y + header.height + 8
            width: Math.min(Math.round(334 * theme.textScale), parent.width - 24)
            room: sheet.height - y - 16
            onClosed: {
                root.menuOpen = false;
                list.forceActiveFocus();
            }
        }
    }
}

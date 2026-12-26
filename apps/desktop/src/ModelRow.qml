import QtQuick
import QtQuick.Layouts

// A row of the model sheet (see ModelPicker::rows): a model with its star and, when it is the chosen one, its connections; a model of a
// computer; the heading of a tab; a sentence; or the choice of following the conversation.
Item {
    id: root

    required property var row
    required property int index
    readonly property var picker: chat.picker
    readonly property bool model: row.type === "model" || row.type === "computer"
    readonly property bool choosable: row.type === "model" || (row.type === "computer" && row.selectable)
    // The first of a search: the one Enter picks.
    readonly property bool first: picker.searching && index === 0 && row.type === "model"

    function pick() {
        if (row.type === "model")
            picker.pickModel(row.modelId);
        else if (row.type === "computer" && row.selectable)
            picker.pickComputer(row.machineId, row.modelId);
        else if (row.type === "follow")
            picker.follow();
    }

    objectName: model ? "modelRow_" + (row.machineId || "") + row.modelId : "modelRow_" + row.id
    implicitHeight: column.implicitHeight

    Accessible.role: row.type === "head" || row.type === "text" ? Accessible.StaticText : Accessible.Button
    Accessible.name: row.name + (row.note ? ", " + row.note : "") + (row.reason ? ". " + row.reason : "")

    Rectangle {
        anchors.fill: parent
        anchors.leftMargin: -8
        anchors.rightMargin: -8
        visible: root.first || ring.visible || (root.choosable && hover.hovered) || (root.row.type === "follow" && hover.hovered)
        radius: theme.corners[10]
        color: root.first ? theme.surfaceAlt : theme.hover
    }
    Rectangle {
        id: ring
        anchors.fill: parent
        anchors.leftMargin: -8
        anchors.rightMargin: -8
        visible: (root.model || root.row.type === "follow") && root.ListView.isCurrentItem && root.ListView.view !== null && root.ListView.view.activeFocus
        radius: theme.corners[10]
        color: "transparent"
        border.width: 2
        border.color: theme.brand
    }

    Column {
        id: column

        width: parent.width

        // The heading of a tab, with how many it has.
        RowLayout {
            visible: root.row.type === "head"
            width: parent.width
            height: visible ? Math.round(44 * theme.textScale) : 0

            Text {
                Layout.fillWidth: true
                Layout.alignment: Qt.AlignBottom
                Layout.bottomMargin: 8
                text: root.row.name
                textFormat: Text.PlainText
                color: theme.fg
                font.pixelSize: theme.textBody
                font.weight: Font.DemiBold
                elide: Text.ElideRight
            }
            Text {
                Layout.alignment: Qt.AlignBottom
                Layout.bottomMargin: 8
                text: root.row.count !== undefined ? root.row.count : ""
                color: theme.muted
                font.pixelSize: theme.textBody
            }
        }

        Text {
            visible: root.row.type === "text"
            width: parent.width
            topPadding: 12
            bottomPadding: 8
            text: root.row.name
            textFormat: Text.PlainText
            color: theme.muted
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }

        RowLayout {
            id: line

            visible: root.model || root.row.type === "follow"
            width: parent.width
            height: visible ? Math.round((root.picker.searching ? 52 : 48) * theme.textScale) : 0
            spacing: 12

            BrandMark {
                visible: root.model
                mark: root.row.mark || ""
            }
            Icon {
                visible: root.row.type === "follow"
                name: "link"
                size: 20
            }
            Text {
                Layout.fillWidth: true
                text: root.row.name
                textFormat: Text.PlainText
                color: theme.fg
                font.pixelSize: theme.textTitle
                font.weight: root.row.chosen === true ? Font.DemiBold : Font.Normal
                elide: Text.ElideRight
            }
            Text {
                visible: root.model && text !== ""
                Layout.maximumWidth: line.width * 0.5
                text: root.row.note || ""
                textFormat: Text.PlainText
                color: theme.muted
                font.family: root.row.type === "model" ? theme.mono : theme.sans
                font.pixelSize: root.row.type === "model" ? theme.textSmall : theme.textBody
                elide: Text.ElideRight
            }
            Icon {
                objectName: "modelChosen_" + root.row.id
                visible: root.row.chosen === true
                name: "check"
                size: 20
            }
            Item {
                id: star

                readonly property bool on: root.row.pinned === true || root.row.favorite === true

                objectName: "modelStar_" + (root.row.star || "")
                visible: root.model && !!root.row.star
                Layout.preferredWidth: 34
                Layout.fillHeight: true

                Accessible.role: root.row.pinned === true ? Accessible.Graphic : Accessible.CheckBox
                Accessible.checked: on
                Accessible.name: root.row.pinned === true ? qsTr("Always in the favorites: %1").arg(root.row.name)
                                 : root.row.favorite === true ? qsTr("Take out of the favorites: %1").arg(root.row.name)
                                                              : qsTr("Add to the favorites: %1").arg(root.row.name)

                Icon {
                    anchors.centerIn: parent
                    name: "star"
                    size: 18
                    color: star.on || starHover.hovered ? theme.fg : theme.muted
                    fill: star.on ? theme.fg : "transparent"
                }
                HoverHandler {
                    id: starHover
                    enabled: root.row.pinned !== true
                    cursorShape: Qt.PointingHandCursor
                }
                TapHandler {
                    enabled: root.row.pinned !== true
                    gesturePolicy: TapHandler.WithinBounds // takes the press: the row under it is not picked
                    onTapped: root.picker.toggleFavorite(root.row.star)
                }
            }
        }

        // Why an installed model cannot be chosen now.
        Text {
            visible: !!root.row.reason
            width: parent.width
            bottomPadding: 8
            text: root.row.reason || ""
            textFormat: Text.PlainText
            color: theme.muted
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }

        Flow {
            visible: connections.count > 0
            width: parent.width
            leftPadding: 34
            topPadding: 2
            bottomPadding: 10
            spacing: 8

            Repeater {
                id: connections

                model: root.row.connections || []

                Rectangle {
                    id: pill

                    required property var modelData

                    objectName: "modelConnection_" + modelData.provider
                    implicitWidth: pillRow.implicitWidth + 24
                    implicitHeight: Math.round(34 * theme.textScale)
                    radius: height / 2
                    color: pillHover.hovered ? theme.hover : "transparent"
                    border.width: 1
                    border.color: modelData.chosen ? theme.fg : theme.border

                    Accessible.role: Accessible.RadioButton
                    Accessible.name: modelData.name
                    Accessible.checked: modelData.chosen

                    Row {
                        id: pillRow
                        anchors.centerIn: parent
                        spacing: 8

                        BrandMark {
                            anchors.verticalCenter: parent.verticalCenter
                            mark: pill.modelData.mark
                            size: 16
                        }
                        Text {
                            anchors.verticalCenter: parent.verticalCenter
                            text: pill.modelData.name
                            textFormat: Text.PlainText
                            color: pill.modelData.chosen ? theme.fg : theme.muted
                            font.pixelSize: theme.textBody
                        }
                    }
                    HoverHandler {
                        id: pillHover
                        cursorShape: Qt.PointingHandCursor
                    }
                    TapHandler {
                        gesturePolicy: TapHandler.WithinBounds
                        onTapped: root.picker.pickConnection(pill.modelData.provider)
                    }
                }
            }
        }

        Divider {
            visible: root.row.type !== "text"
            width: parent.width
            tone: root.row.type === "head" ? theme.hairline : theme.border
        }
    }

    HoverHandler {
        id: hover
        cursorShape: root.choosable || root.row.type === "follow" ? Qt.PointingHandCursor : Qt.ArrowCursor
    }
    TapHandler {
        enabled: root.choosable || root.row.type === "follow"
        onTapped: root.pick()
    }
}

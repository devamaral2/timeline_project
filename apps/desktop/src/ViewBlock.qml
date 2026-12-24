import QtQuick
import QtQuick.Layouts

// One block of an artifact's screen (ADR 0074), drawn with the app's own
// colours and type: the desktop translator of the JSON that the web and Android
// read too (packages/contracts/src/artifacts/artifact-view.ts). Texts arrive
// formatted and in the person's language. A block this version does not know
// shows its `say`, or nothing.
Loader {
    id: root

    property var block: ({})
    property real hue: -1

    readonly property var items: block.items || []

    function tint(name) {
        void theme.light;
        void theme.muted;
        switch (name) {
        case "type":
            return root.hue < 0 ? theme.brand : theme.projectColor(Math.round(root.hue));
        case "sleep":
            return theme.typeColor("sleep");
        case "routine":
            return theme.routine;
        case "warning":
        case "warn":
            return theme.warning;
        case "danger":
        case "bad":
            return theme.destructive;
        case "good":
            return theme.typeColor("whatsapp_summary");
        case "ink":
            return theme.fg;
        case "faint":
        case "":
            return theme.muted;
        case "macro-protein":
            return theme.typeColor("news");
        case "macro-carbs":
            return theme.typeColor("food");
        case "macro-fat":
            return theme.typeColor("youtube_transcript");
        default:
            return theme.brand;
        }
    }
    // [{value, unit}] as one text: "7 h 02 min".
    function amountText(amount) {
        return (amount || []).map(part => part.unit ? part.value + " " + part.unit : part.value).join(" ");
    }
    function joined(parts) {
        return parts.filter(part => part !== undefined && part !== null && part !== "").join("  ");
    }
    // Facts, pairs, rows and parts are the same line: a name (and a note) on
    // the left, a measure on the right.
    function lines() {
        switch (block.type) {
        case "facts":
            return items.map(item => ({
                        "title": item.label, "value": item.asideFirst ? joined([item.aside, item.value, item.pill]) : joined([item.value, item.aside, item.pill])
                    }));
        case "pairs":
            return items.map(item => ({
                        "title": item.label, "value": item.value
                    }));
        case "parts":
            return items.map(item => ({
                        "title": item.label, "note": item.pill, "value": joined([amountText(item.amount), item.share]), "dot": item.color
                    }));
        default:
            return items.map(item => ({
                        "title": item.title,
                        "note": joined([item.note].concat((item.detail || []).map(part => "\n" + part.title + ": " + part.chips.join(" · ")))),
                        "value": amountText(item.amount), "strong": true
                    }));
        }
    }

    sourceComponent: {
        switch (block.type) {
        case "title":
            return titleBlock;
        case "figures":
            return figuresBlock;
        case "progress":
            return progressBlock;
        case "stats":
            return statsBlock;
        case "facts":
        case "pairs":
        case "rows":
        case "parts":
            return linesBlock;
        case "steps":
            return stepsBlock;
        case "table":
            return tableBlock;
        case "ranges":
            return rangesBlock;
        case "scale":
            return scaleBlock;
        case "route":
        case "line":
            return pathBlock;
        case "bars":
            return barsBlock;
        case "text":
        case "status":
            return textBlock;
        case "section":
        case "group":
            return groupBlock;
        default:
            return block.say ? sayBlock : null;
        }
    }

    component Words: Text {
        color: theme.muted
        font.pixelSize: theme.textLabel
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
    }
    component Measure: Text {
        color: theme.fg
        font.family: theme.mono
        font.pixelSize: theme.textLabel
        font.weight: Font.Medium
        textFormat: Text.PlainText
    }
    component Hairline: Rectangle {
        implicitHeight: 1
        color: theme.hairline
    }
    // A thin bar filled from 0 to 100.
    component Bar: Rectangle {
        id: bar
        property real percent: 0
        property color tone: theme.brand
        implicitHeight: 4
        radius: 2
        color: theme.border
        Rectangle {
            width: parent.width * Math.max(0, Math.min(100, bar.percent)) / 100
            height: parent.height
            radius: parent.radius
            color: bar.tone
        }
    }

    Component {
        id: titleBlock
        Words {
            text: root.block.text
            color: theme.fg
            font.pixelSize: root.block.size === "lg" ? theme.textDisplay : theme.textLarge
            font.weight: Font.DemiBold
        }
    }

    Component {
        id: figuresBlock
        RowLayout {
            spacing: 16
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 4
                Words {
                    text: root.block.main.label
                }
                Row {
                    spacing: 5
                    Repeater {
                        model: root.block.main.amount
                        delegate: Row {
                            id: pair
                            required property var modelData
                            spacing: 4
                            Text {
                                id: figure
                                text: pair.modelData.value
                                color: theme.fg
                                font.pixelSize: Math.round(theme.textHero * 1.4)
                                font.weight: Font.DemiBold
                                textFormat: Text.PlainText
                            }
                            Words {
                                visible: text !== ""
                                text: pair.modelData.unit || ""
                                y: figure.baselineOffset - baselineOffset
                            }
                        }
                    }
                }
            }
            ColumnLayout {
                visible: root.block.side !== undefined
                Layout.alignment: Qt.AlignBottom
                spacing: 4
                Words {
                    Layout.alignment: Qt.AlignRight
                    text: root.block.side ? root.block.side.label : ""
                }
                Measure {
                    Layout.alignment: Qt.AlignRight
                    text: root.block.side ? root.amountText(root.block.side.amount) : ""
                    font.pixelSize: theme.textHeadline
                    font.weight: Font.DemiBold
                }
            }
        }
    }

    Component {
        id: progressBlock
        ColumnLayout {
            spacing: 8
            RowLayout {
                visible: root.block.label !== undefined
                Layout.fillWidth: true
                Words {
                    Layout.fillWidth: true
                    text: root.block.label || ""
                }
                Measure {
                    text: root.block.value || ""
                }
            }
            Bar {
                Layout.fillWidth: true
                percent: root.block.percent
                tone: root.tint(root.block.color)
                Accessible.role: Accessible.StaticText
                Accessible.name: root.block.say || ""
            }
        }
    }

    Component {
        id: statsBlock
        Rectangle {
            implicitHeight: stats.implicitHeight + 22
            radius: theme.corners[14]
            color: theme.surface
            border.width: 1
            border.color: theme.hairline
            RowLayout {
                id: stats
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.leftMargin: 12
                anchors.rightMargin: 12
                spacing: 12
                Repeater {
                    model: root.items
                    delegate: ColumnLayout {
                        id: stat
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.preferredWidth: 1
                        Layout.alignment: Qt.AlignTop
                        spacing: 2
                        Words {
                            Layout.fillWidth: true
                            text: stat.modelData.value
                            color: theme.fg
                            font.pixelSize: theme.textHeadline
                            font.weight: Font.DemiBold
                        }
                        Words {
                            Layout.fillWidth: true
                            text: stat.modelData.label
                            font.pixelSize: theme.textBody
                        }
                        Words {
                            Layout.fillWidth: true
                            visible: text !== ""
                            text: stat.modelData.hint || ""
                            color: root.tint(stat.modelData.tone || "faint")
                            font.family: theme.mono
                            font.pixelSize: theme.textSmall
                        }
                    }
                }
            }
        }
    }

    Component {
        id: linesBlock
        // A Column, not a layout: lines of wrapped text in nested layouts loop on Qt 6.4 (README, "Keeping Qt 6.4 working").
        Column {
            // The divided bar over the parts of a whole.
            Column {
                visible: root.block.type === "parts" && root.block.bar !== "none"
                bottomPadding: 10
                RowLayout {
                    width: root.width
                    spacing: 2
                    Repeater {
                        model: root.block.type === "parts" ? root.items.filter(item => item.weight > 0) : []
                        delegate: Rectangle {
                            required property var modelData
                            Layout.fillWidth: true
                            Layout.minimumWidth: 2
                            Layout.preferredWidth: modelData.weight * 1000
                            implicitHeight: root.block.bar === "thick" ? 12 : 5
                            radius: 2
                            color: root.tint(modelData.color)
                        }
                    }
                }
            }
            Repeater {
                model: root.lines()
                delegate: Column {
                    id: line
                    required property var modelData
                    topPadding: 9
                    spacing: 9
                    RowLayout {
                        width: root.width
                        spacing: 8
                        Rectangle {
                            visible: line.modelData.dot !== undefined
                            implicitWidth: 8
                            implicitHeight: 8
                            radius: 4
                            color: root.tint(line.modelData.dot)
                        }
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 1
                            Words {
                                Layout.fillWidth: true
                                text: line.modelData.title
                                color: line.modelData.strong ? theme.fg : theme.muted
                                font.pixelSize: line.modelData.strong ? theme.textLead : theme.textLabel
                                font.weight: line.modelData.strong ? Font.Medium : Font.Normal
                            }
                            Words {
                                Layout.fillWidth: true
                                visible: text !== ""
                                text: line.modelData.note || ""
                            }
                        }
                        Measure {
                            Layout.maximumWidth: root.width * 0.6
                            visible: text !== ""
                            text: line.modelData.value || ""
                            horizontalAlignment: Text.AlignRight
                            wrapMode: Text.Wrap
                        }
                    }
                    Hairline {
                        width: root.width
                    }
                }
            }
        }
    }

    Component {
        id: stepsBlock
        ColumnLayout {
            spacing: 10
            Repeater {
                model: root.items
                delegate: RowLayout {
                    id: step
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    spacing: 10
                    Measure {
                        Layout.alignment: Qt.AlignTop
                        text: step.index + 1
                        color: theme.muted
                    }
                    Words {
                        Layout.fillWidth: true
                        text: step.modelData
                        color: theme.fg
                        font.pixelSize: theme.textTitle
                    }
                }
            }
        }
    }

    Component {
        id: tableBlock
        GridLayout {
            id: grid
            readonly property var header: (root.block.columns || []).map(column => ({
                        "text": column.label, "head": true
                    }))
            columns: Math.max(1, header.length)
            // As tabelas dos tipos da pessoa e do chat pedem mais espaco, para dois numeros nao se lerem como um.
            columnSpacing: root.block.roomy === true ? 16 : 10
            rowSpacing: 8
            Repeater {
                model: grid.header.concat(...(root.block.rows || []).map(row => (root.block.columns || []).map((column, cell) => ({
                                    "text": row.cells[cell] || "—", "strong": cell === 0 || column.strong === true
                                }))))
                delegate: Text {
                    required property var modelData
                    required property int index
                    readonly property bool first: index % root.block.columns.length === 0
                    Layout.fillWidth: first
                    Layout.alignment: first ? Qt.AlignLeft : Qt.AlignRight
                    text: modelData.text
                    color: modelData.strong ? theme.fg : theme.muted
                    font.family: modelData.head || first ? Qt.application.font.family : theme.mono
                    font.pixelSize: modelData.head ? theme.textSmall : theme.textLabel
                    textFormat: Text.PlainText
                    wrapMode: first ? Text.Wrap : Text.NoWrap
                }
            }
        }
    }

    Component {
        id: rangesBlock
        ColumnLayout {
            spacing: 14
            Repeater {
                model: root.items
                delegate: ColumnLayout {
                    id: range
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true
                        Words {
                            Layout.fillWidth: true
                            text: range.modelData.label
                        }
                        Measure {
                            text: range.modelData.value
                        }
                    }
                    Bar {
                        Layout.fillWidth: true
                        Rectangle {
                            x: (parent.width - width) * range.modelData.position / 100
                            y: -2
                            width: 8
                            height: 8
                            radius: 4
                            color: theme.fg
                        }
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        Measure {
                            Layout.fillWidth: true
                            text: range.modelData.min
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                        }
                        Measure {
                            text: range.modelData.max
                            color: theme.muted
                            font.pixelSize: theme.textSmall
                        }
                    }
                }
            }
        }
    }

    Component {
        id: scaleBlock
        Column {
            spacing: 12
            Repeater {
                model: root.items
                delegate: RowLayout {
                    id: note
                    required property var modelData
                    width: root.width
                    spacing: 12
                    Words {
                        Layout.preferredWidth: root.width * 0.28
                        text: note.modelData.label
                    }
                    Repeater {
                        model: root.block.max
                        delegate: Bar {
                            required property int index
                            Layout.fillWidth: true
                            implicitHeight: 6
                            percent: 100 * (note.modelData.amount - index)
                            tone: theme.fg
                        }
                    }
                    Measure {
                        text: note.modelData.value
                    }
                }
            }
        }
    }

    // A route or a trend: a line through points already in order.
    Component {
        id: pathBlock
        ColumnLayout {
            spacing: 6
            RowLayout {
                visible: root.block.type === "line"
                Layout.fillWidth: true
                Words {
                    Layout.fillWidth: true
                    text: root.items.length > 0 ? root.items[root.items.length - 1].label : ""
                }
                Measure {
                    text: root.items.length > 0 ? root.items[root.items.length - 1].text : ""
                }
            }
            Canvas {
                id: canvas
                readonly property color stroke: root.tint("type")
                readonly property var points: {
                    if (root.block.type === "route")
                        return root.block.points || [];
                    const values = root.items.map(item => item.value);
                    const low = Math.min(...values);
                    const span = Math.max(...values) - low || 1;
                    return values.map((value, at) => [values.length < 2 ? 50 : at * 100 / (values.length - 1), 100 - (value - low) * 100 / span]);
                }
                readonly property real boxWidth: root.block.type === "route" ? root.block.width : 100
                readonly property real boxHeight: root.block.type === "route" ? root.block.height : 100

                Layout.fillWidth: true
                implicitHeight: root.block.type === "route" ? 200 : 120
                onStrokeChanged: requestPaint()
                onWidthChanged: requestPaint()
                onPaint: {
                    const pen = getContext("2d");
                    pen.reset();
                    if (points.length === 0)
                        return;
                    const inner = 6;
                    let across = (width - inner * 2) / boxWidth, down = (height - inner * 2) / boxHeight;
                    // A route keeps its shape; a trend fills the width.
                    if (root.block.type === "route")
                        across = down = Math.min(across, down);
                    const left = (width - boxWidth * across) / 2, top = (height - boxHeight * down) / 2;
                    pen.strokeStyle = stroke;
                    pen.fillStyle = stroke;
                    pen.lineWidth = 2;
                    pen.lineJoin = "round";
                    pen.beginPath();
                    points.forEach((point, at) => {
                        if (at === 0)
                            pen.moveTo(left + point[0] * across, top + point[1] * down);
                        else
                            pen.lineTo(left + point[0] * across, top + point[1] * down);
                    });
                    pen.stroke();
                    const last = points[points.length - 1];
                    pen.beginPath();
                    pen.arc(left + last[0] * across, top + last[1] * down, 4, 0, Math.PI * 2);
                    pen.fill();
                }
                Accessible.role: Accessible.Graphic
                Accessible.name: root.block.say || ""
            }
        }
    }

    Component {
        id: barsBlock
        RowLayout {
            id: bars
            readonly property real peak: Math.max(1e-9, ...root.items.map(item => item.value))
            spacing: 4
            Repeater {
                model: root.items
                delegate: ColumnLayout {
                    id: column
                    required property var modelData
                    Layout.fillWidth: true
                    Layout.preferredWidth: 1
                    Layout.alignment: Qt.AlignBottom
                    spacing: 3
                    Measure {
                        Layout.fillWidth: true
                        text: column.modelData.text
                        font.pixelSize: theme.textSmall
                        horizontalAlignment: Text.AlignHCenter
                        elide: Text.ElideRight
                    }
                    Rectangle {
                        Layout.alignment: Qt.AlignHCenter
                        implicitWidth: 20
                        implicitHeight: Math.max(2, 100 * column.modelData.value / bars.peak)
                        radius: 3
                        color: root.tint("type")
                    }
                    Words {
                        Layout.fillWidth: true
                        text: column.modelData.label
                        font.pixelSize: theme.textSmall
                        horizontalAlignment: Text.AlignHCenter
                        wrapMode: Text.NoWrap
                        elide: Text.ElideRight
                    }
                }
            }
        }
    }

    Component {
        id: textBlock
        Words {
            readonly property bool body: root.block.type === "text" && root.block.style === "body"
            text: root.block.text
            color: root.block.tone === "error" ? theme.destructive : body ? theme.fg : theme.muted
            font.pixelSize: body ? theme.textTitle : theme.textLabel
        }
    }

    Component {
        id: sayBlock
        Words {
            text: root.block.say
        }
    }

    Component {
        id: groupBlock
        ColumnLayout {
            spacing: 10
            RowLayout {
                visible: root.block.title !== undefined
                Layout.fillWidth: true
                spacing: 10
                Words {
                    text: root.joined([root.block.title, root.block.count, root.block.badge])
                    font.capitalization: Font.AllUppercase
                    font.family: theme.mono
                    font.letterSpacing: 1
                    font.pixelSize: theme.textSmall
                }
                Hairline {
                    Layout.fillWidth: true
                }
            }
            // By address, not by type: a QML type cannot contain itself.
            Loader {
                Layout.fillWidth: true
                Component.onCompleted: setSource("ViewBlocks.qml", {
                    "blocks": root.block.children,
                    "hue": root.hue
                })
            }
        }
    }
}

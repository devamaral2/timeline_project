import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The models of this computer (ticket #531, ADR 0091), over a dimmed window: each one with its size and whether this computer runs it
// well, and what can be done with it (download, stop, continue, use, delete). Esc or a click outside closes it. All state is in
// `modelLibrary`; Main.qml loads this only while `workspace.modelsOpen`.
Rectangle {
    id: root

    objectName: "modelsView"
    color: theme.scrim

    // Whose deletion is being confirmed ("" when none).
    property string confirming: ""
    // The model that was asked for a download that could not start, and why the library said it.
    property string refusedId: ""

    Component.onCompleted: modelLibrary.refresh()

    // Decimal gigabytes with one place, in the language of the person (2,6 GB).
    function gb(bytes) {
        return Number(bytes / 1e9).toLocaleString(Qt.locale(), "f", 1);
    }
    function mb(bytes) {
        return Number(bytes / 1e6).toLocaleString(Qt.locale(), "f", 0);
    }

    // What went wrong, in words: the kinds `FileDownload` and `LlamaInstall` give.
    function problem(kind) {
        switch (kind) {
        case "insecure":
            return qsTr("The link is not safe, so nothing was downloaded.");
        case "space":
            return qsTr("There is not enough free space.");
        case "diskFull":
            return qsTr("The disk filled up. Free some space and continue.");
        case "network":
            return qsTr("The connection failed. Continue when it is back.");
        case "http":
            return qsTr("The server refused the download.");
        case "size":
            return qsTr("The file came with another size than expected, so it was deleted.");
        case "hash":
            return qsTr("The file did not match its checksum, so it was deleted.");
        case "file":
            return qsTr("The file could not be saved in the app's folder.");
        case "extract":
            return qsTr("The package could not be opened.");
        case "unsupported":
            return qsTr("There is no official package for this computer.");
        case "unusable":
            return qsTr("The program was set up but does not run on this computer.");
        default:
            return qsTr("The download failed.");
        }
    }

    function stateText(m) {
        if (m.notice === "doesNotFit")
            return qsTr("%1 GB, does not fit").arg(gb(m.bytes));
        if (m.notice === "noSpace")
            return qsTr("Needs %1 GB free, %2 GB available").arg(gb(m.needed)).arg(gb(m.available));
        switch (m.state) {
        case "ready":
            return qsTr("%1 GB, ready").arg(gb(m.bytes));
        case "downloading":
            return qsTr("Downloading %1 of %2 GB").arg(gb(m.downloadedBytes)).arg(gb(m.bytes));
        case "verifying":
            return qsTr("Checking the file, %1 of %2 GB").arg(gb(m.verifiedBytes)).arg(gb(m.bytes));
        case "queued":
            return qsTr("Waiting for its turn");
        case "partial":
            return qsTr("Stopped at %1 of %2 GB").arg(gb(m.downloadedBytes)).arg(gb(m.bytes));
        case "failed":
            return m.downloadedBytes > 0 ? qsTr("%1 Stopped at %2 of %3 GB.").arg(problem(m.error)).arg(gb(m.downloadedBytes)).arg(gb(m.bytes))
                                         : problem(m.error);
        default:
            break;
        }
        if (m.fits === "good")
            return qsTr("%1 GB, runs well").arg(gb(m.bytes));
        if (m.fits === "slow")
            return qsTr("%1 GB, runs slowly").arg(gb(m.bytes));
        return qsTr("%1 GB, does not fit").arg(gb(m.bytes));
    }

    function programText(p) {
        switch (p.state) {
        case "downloading":
            return qsTr("Downloading the program, %1 of %2 MB").arg(mb(p.doneBytes)).arg(mb(p.packageBytes));
        case "checking":
            return qsTr("Checking the program");
        case "unpacking":
            return qsTr("Opening the program");
        case "failed":
            return problem(p.error);
        case "old":
            return qsTr("The llama.cpp on this computer is too old for these models. The app can download the official version (%1 MB) and use it, without changing yours.").arg(mb(p.packageBytes));
        default:
            return qsTr("To run %1 this computer needs the llama.cpp program. The app can download the official version (%2 MB) from GitHub, check it and keep it in its own folder. Nothing else on this computer changes.").arg(p.wanted).arg(mb(p.packageBytes));
        }
    }

    MouseArea {
        anchors.fill: parent
        onClicked: workspace.modelsOpen = false
    }

    Rectangle {
        anchors.centerIn: parent
        width: Math.min(Math.round(560 * theme.textScale), parent.width - 32)
        implicitHeight: card.implicitHeight + 40
        height: Math.min(implicitHeight, parent.height - 32)
        radius: theme.corners[14]
        color: theme.surface
        border.width: 1
        border.color: theme.border

        // Swallows clicks, so only the dimmed area closes the window.
        MouseArea {
            anchors.fill: parent
        }

        ColumnLayout {
            id: card
            anchors.fill: parent
            anchors.margins: 20
            spacing: 12

            RowLayout {
                Layout.fillWidth: true

                Icon {
                    name: "models"
                    size: 14
                    color: theme.brandText
                }
                Text {
                    objectName: "modelsTitle"
                    Layout.fillWidth: true
                    text: qsTr("Models on this computer")
                    color: theme.fg
                    font.pixelSize: theme.textHeadline
                    font.family: theme.display
                    elide: Text.ElideRight
                }
                IconButton {
                    objectName: "modelsClose"
                    icon: "close"
                    iconSize: 14
                    tip: qsTr("Close (Esc)")
                    onClicked: workspace.modelsOpen = false
                }
            }
            Divider {
                Layout.fillWidth: true
            }
            Text {
                Layout.fillWidth: true
                text: qsTr("They run on this computer and never charge per message.")
                color: theme.muted
                font.pixelSize: theme.textBody
                wrapMode: Text.Wrap
            }

            // The program that runs them: asked about only when a model waits for it.
            Rectangle {
                id: programCard
                objectName: "modelsProgram"
                Layout.fillWidth: true
                visible: modelLibrary.program.asking || ["downloading", "checking", "unpacking", "failed"].indexOf(modelLibrary.program.state) >= 0
                implicitHeight: programColumn.implicitHeight + 24
                radius: theme.corners[8]
                color: theme.surfaceAlt
                border.width: 1
                border.color: theme.border

                readonly property bool working: ["downloading", "checking", "unpacking"].indexOf(modelLibrary.program.state) >= 0

                ColumnLayout {
                    id: programColumn
                    anchors.fill: parent
                    anchors.margins: 12
                    spacing: 8

                    Text {
                        objectName: "modelsProgramText"
                        Layout.fillWidth: true
                        text: root.programText(modelLibrary.program)
                        color: modelLibrary.program.state === "failed" ? theme.destructive : theme.fg
                        font.pixelSize: theme.textBody
                        wrapMode: Text.Wrap
                        Accessible.role: Accessible.StaticText
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        visible: modelLibrary.program.state === "downloading"
                        implicitHeight: 2
                        color: theme.border

                        Rectangle {
                            height: parent.height
                            width: modelLibrary.program.packageBytes > 0 ? parent.width * Math.min(1, modelLibrary.program.doneBytes / modelLibrary.program.packageBytes) : 0
                            color: theme.brand
                        }
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8

                        DialogButton {
                            objectName: "modelsProgramStop"
                            visible: programCard.working
                            label: qsTr("Stop")
                            onClicked: modelLibrary.stopProgram()
                        }
                        DialogButton {
                            objectName: "modelsProgramOk"
                            visible: !programCard.working
                            primary: true
                            label: modelLibrary.program.state === "failed" ? qsTr("Try again") : qsTr("Download the program")
                            onClicked: modelLibrary.installProgram()
                        }
                        DialogButton {
                            objectName: "modelsProgramNo"
                            visible: !programCard.working
                            label: qsTr("Not now")
                            onClicked: modelLibrary.declineProgram()
                        }
                        Item {
                            Layout.fillWidth: true
                        }
                    }
                }
            }

            Flickable {
                id: scroll
                objectName: "modelsList"
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(rows.implicitHeight, root.height - 220)
                contentHeight: rows.implicitHeight
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: ScrollBar {}

                ColumnLayout {
                    id: rows
                    width: scroll.width
                    spacing: 0

                    Repeater {
                        model: modelLibrary.models

                        delegate: ColumnLayout {
                            id: row

                            required property var modelData
                            readonly property bool running: modelData.state === "downloading" || modelData.state === "verifying" || modelData.state === "queued"
                            readonly property bool kept: modelData.state === "partial" || modelData.state === "failed"
                            readonly property bool sure: root.confirming === modelData.id
                            property string refused: ""

                            objectName: "modelRow-" + modelData.id
                            Layout.fillWidth: true
                            spacing: 0

                            Divider {
                                Layout.fillWidth: true
                            }
                            RowLayout {
                                Layout.fillWidth: true
                                Layout.topMargin: 10
                                Layout.bottomMargin: 10
                                spacing: 12

                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 2

                                    RowLayout {
                                        spacing: 8

                                        Text {
                                            objectName: "modelName-" + row.modelData.id
                                            text: row.modelData.name
                                            color: theme.fg
                                            font.pixelSize: theme.textLabel
                                            font.weight: Font.Medium
                                        }
                                        Text {
                                            text: row.modelData.company
                                            color: theme.muted
                                            font.pixelSize: theme.textSmall
                                        }
                                        Rectangle {
                                            visible: row.modelData.inUse
                                            implicitWidth: 8
                                            implicitHeight: 8
                                            radius: theme.corners[4]
                                            color: theme.brand
                                        }
                                        Text {
                                            visible: row.modelData.inUse
                                            text: qsTr("In use")
                                            color: theme.brandText
                                            font.pixelSize: theme.textSmall
                                        }
                                    }
                                    Text {
                                        objectName: "modelState-" + row.modelData.id
                                        Layout.fillWidth: true
                                        text: row.sure ? qsTr("Delete %1 and free %2 GB?").arg(row.modelData.name).arg(root.gb(row.modelData.downloadedBytes))
                                                       : row.refused !== "" ? row.refused : root.stateText(row.modelData)
                                        color: row.modelData.state === "failed" || row.modelData.notice !== "" ? theme.destructive : theme.muted
                                        font.pixelSize: theme.textBody
                                        wrapMode: Text.Wrap
                                        Accessible.role: Accessible.StaticText
                                    }
                                }

                                RowLayout {
                                    spacing: 8

                                    DialogButton {
                                        objectName: "modelDownload-" + row.modelData.id
                                        visible: !row.sure && row.modelData.state === "notDownloaded" && row.modelData.fits !== "no"
                                        label: qsTr("Download")
                                        Accessible.name: qsTr("Download %1, %2 GB").arg(row.modelData.name).arg(root.gb(row.modelData.bytes))
                                        onClicked: {
                                            row.refused = "";
                                            modelLibrary.askDownload(row.modelData.id);
                                        }
                                    }
                                    DialogButton {
                                        objectName: "modelContinue-" + row.modelData.id
                                        visible: !row.sure && row.kept && row.modelData.fits !== "no"
                                        label: qsTr("Continue")
                                        Accessible.name: qsTr("Continue downloading %1").arg(row.modelData.name)
                                        onClicked: {
                                            row.refused = "";
                                            modelLibrary.askDownload(row.modelData.id);
                                        }
                                    }
                                    DialogButton {
                                        objectName: "modelStop-" + row.modelData.id
                                        visible: !row.sure && row.running
                                        label: qsTr("Stop")
                                        Accessible.name: qsTr("Stop downloading %1").arg(row.modelData.name)
                                        onClicked: modelLibrary.stop(row.modelData.id)
                                    }
                                    DialogButton {
                                        objectName: "modelUse-" + row.modelData.id
                                        visible: !row.sure && row.modelData.state === "ready"
                                        primary: true
                                        label: qsTr("Chat")
                                        Accessible.name: qsTr("Start a chat with %1").arg(row.modelData.name)
                                        onClicked: {
                                            workspace.modelsOpen = false;
                                            workspace.newChatOpen = true;
                                        }
                                    }
                                    DialogButton {
                                        objectName: "modelDelete-" + row.modelData.id
                                        visible: !row.sure && (row.modelData.state === "ready" || row.kept)
                                        enabled: !row.modelData.inUse
                                        label: row.modelData.state === "ready" ? qsTr("Delete") : qsTr("Discard")
                                        Accessible.name: qsTr("Delete %1").arg(row.modelData.name)
                                        onClicked: {
                                            row.refused = "";
                                            root.confirming = row.modelData.id;
                                        }
                                    }
                                    DialogButton {
                                        objectName: "modelDeleteSure-" + row.modelData.id
                                        visible: row.sure
                                        danger: true
                                        label: qsTr("Delete")
                                        onClicked: {
                                            root.confirming = "";
                                            if (modelLibrary.askRemove(row.modelData.id) === "inUse")
                                                row.refused = qsTr("A chat is using it. Wait for the answer to end.");
                                        }
                                    }
                                    DialogButton {
                                        objectName: "modelDeleteCancel-" + row.modelData.id
                                        visible: row.sure
                                        label: qsTr("Cancel")
                                        onClicked: root.confirming = ""
                                    }
                                }
                            }
                            // The progress of the download, and of its check afterwards.
                            Rectangle {
                                Layout.fillWidth: true
                                visible: row.modelData.state === "downloading" || row.modelData.state === "verifying"
                                implicitHeight: 2
                                color: theme.border

                                Rectangle {
                                    objectName: "modelProgress-" + row.modelData.id
                                    height: parent.height
                                    width: parent.width * Math.min(1, (row.modelData.state === "verifying" ? row.modelData.verifiedBytes : row.modelData.downloadedBytes) / Math.max(1, row.modelData.bytes))
                                    color: theme.brand
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

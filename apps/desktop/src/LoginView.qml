import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Shown while nobody is signed in: the server, an e-mail and a password.
// Errors (wrong credentials, a rate limit, a server that does not answer) are
// said here, in words, and never retried by themselves.
Rectangle {
    id: root

    objectName: "loginView"
    color: theme.bg

    readonly property bool busy: session.state === "signingIn"
    readonly property bool ready: email.text.trim() !== "" && password.text !== "" && !busy

    // A refused address stays in the field to be fixed, with the reason below, and
    // nothing is sent: not even to the server of before.
    function useServer() {
        if (!session.setBaseUrl(server.text))
            return false;
        server.text = Qt.binding(() => session.baseUrl);
        return true;
    }

    function submit() {
        if (!ready || !useServer())
            return;
        session.login(email.text, password.text);
    }

    ColumnLayout {
        anchors.centerIn: parent
        width: 340
        spacing: 12

        BraidEmblem {
            Layout.alignment: Qt.AlignHCenter
            size: 52
        }
        Label {
            Layout.alignment: Qt.AlignHCenter
            text: "Candeia"
            color: theme.fg
            font.pixelSize: theme.textDisplay
            font.family: theme.display
            font.weight: theme.designSystem ? Font.Normal : Font.DemiBold
        }
        Label {
            Layout.alignment: Qt.AlignHCenter
            Layout.bottomMargin: 10
            text: qsTr("Sign in to your server")
            color: theme.muted
            font.pixelSize: theme.textLabel
        }

        Label {
            text: qsTr("Server")
            color: theme.muted
            font.pixelSize: theme.textBody
        }
        Field {
            id: server
            objectName: "loginServer"
            Layout.fillWidth: true
            fieldHeight: 34
            text: session.baseUrl
            onAccepted: {
                if (root.useServer())
                    email.forceActiveFocus();
            }
        }

        Label {
            Layout.topMargin: 4
            text: qsTr("E-mail")
            color: theme.muted
            font.pixelSize: theme.textBody
        }
        Field {
            id: email
            objectName: "loginEmail"
            Layout.fillWidth: true
            fieldHeight: 34
            onAccepted: password.forceActiveFocus()
        }

        Label {
            Layout.topMargin: 4
            text: qsTr("Password")
            color: theme.muted
            font.pixelSize: theme.textBody
        }
        Field {
            id: password
            objectName: "loginPassword"
            Layout.fillWidth: true
            fieldHeight: 34
            echoMode: TextInput.Password
            onAccepted: root.submit()
        }

        Label {
            id: error
            objectName: "loginError"
            Layout.fillWidth: true
            visible: text !== ""
            text: session.errorMessage
            color: theme.destructive
            font.pixelSize: theme.textLabel
            wrapMode: Text.Wrap
        }

        Rectangle {
            id: submit
            objectName: "loginSubmit"
            Layout.fillWidth: true
            Layout.topMargin: 6
            implicitHeight: 36
            radius: theme.corners[4]
            color: theme.primary
            opacity: root.ready ? 1 : 0.5

            Label {
                anchors.centerIn: parent
                text: root.busy ? qsTr("Signing in…") : qsTr("Sign in")
                color: theme.primaryFg
                font.pixelSize: theme.textLabel
                font.weight: Font.Medium
            }
            TapHandler {
                enabled: root.ready
                onTapped: root.submit()
            }
        }

        Label {
            Layout.fillWidth: true
            visible: session.keyringWarning
            text: qsTr("The system keyring is not available: the session is kept only until you close the app.")
            color: theme.warning
            font.pixelSize: theme.textBody
            wrapMode: Text.Wrap
        }
    }
}

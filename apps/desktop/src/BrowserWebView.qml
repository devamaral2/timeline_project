import QtQuick
import QtQuick.Controls
import QtWebEngine

// The page of the worktree's preview address, in Chromium. BrowserPanel loads
// this file only when Qt WebEngine was started (preview.embedAvailable) and
// there is an address, so the import above is resolved only then: tests and
// --demo never get here. Chromium starts when the WebEngineView is made.
//
// The local preview is https://<slug>.braid.local:8443 on Caddy's internal CA.
// A certificate the system does not trust is refused, never accepted silently:
// Chromium's own error page shows in the view and a line below says how to
// trust the CA.
Item {
    id: root

    objectName: "browserWebView"

    property bool certificateProblem: false
    property string failure: ""

    // The panel's Reload button asks the page again.
    function reload() {
        view.reload();
    }

    WebEngineView {
        id: view

        objectName: "browserPage"
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: notice.visible ? notice.top : parent.bottom
        url: preview.url
        // A click on the page never starts another program (Chromium's default would hand an
        // unknown scheme to the desktop).
        settings.unknownUrlSchemePolicy: WebEngineSettings.DisallowUnknownUrlSchemes

        onCertificateError: function (error) {
            root.certificateProblem = true;
            error.rejectCertificate();
        }
        onLoadingChanged: function (info) {
            if (info.status === WebEngineLoadingInfo.LoadSucceededStatus) {
                root.failure = "";
                root.certificateProblem = false;
            } else if (info.status === WebEngineLoadingInfo.LoadFailedStatus) {
                root.failure = info.errorString;
            }
        }
    }

    Rectangle {
        id: notice

        objectName: "browserWebNotice"
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: noticeText.implicitHeight + 16
        visible: root.certificateProblem || root.failure !== ""
        color: theme.surface
        border.width: 1
        border.color: theme.border

        Label {
            id: noticeText

            objectName: "browserWebNoticeText"
            anchors.fill: parent
            anchors.margins: 8
            wrapMode: Text.Wrap
            verticalAlignment: Text.AlignVCenter
            color: theme.destructive
            font.pixelSize: theme.textBody
            text: root.certificateProblem
                ? qsTr("This address uses a certificate the system does not trust yet. Run pnpm caddy:trust, then reload.")
                : qsTr("The page did not load: %1").arg(root.failure)
        }
    }
}

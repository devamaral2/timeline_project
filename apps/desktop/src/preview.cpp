#include "preview.h"

#include <QClipboard>
#include <QDesktopServices>
#include <QGuiApplication>

#include "links.h"

Preview::Preview(Worktree *worktree, QObject *parent)
    : QObject(parent), m_worktree(worktree), m_probe(Worktree::networkProbe(this)),
      m_opener([](const QUrl &url) { return QDesktopServices::openUrl(url); }),
      m_copier([](const QString &text) {
          if (qGuiApp)
              qGuiApp->clipboard()->setText(text);
      }) {
    connect(m_worktree, &Worktree::previewChanged, this, &Preview::syncUrl);
    syncUrl();
}

bool Preview::embedWanted(const QStringList &arguments, const QString &platformEnvironment) {
    if (arguments.contains("--demo"))
        return false;
    // The platform comes from `-platform name[:options]` (also --platform and
    // the =name form) before QT_QPA_PLATFORM, as Qt itself picks it.
    QString platform = platformEnvironment;
    for (int i = 1; i < arguments.size(); ++i) {
        const QString &argument = arguments[i];
        if ((argument == "-platform" || argument == "--platform") && i + 1 < arguments.size())
            platform = arguments[i + 1];
        else if (argument.startsWith("-platform=") || argument.startsWith("--platform="))
            platform = argument.section('=', 1);
    }
    platform = platform.section(':', 0, 0).trimmed().toLower();
    return platform != "offscreen" && platform != "minimal";
}

void Preview::syncUrl() {
    const QString url = m_worktree->previewUrl();
    if (url == m_url)
        return;
    m_url = url;
    emit urlChanged();
    reload();
}

void Preview::setState(const QString &state) {
    if (state == m_state)
        return;
    m_state = state;
    emit stateChanged();
}

void Preview::reload() {
    const int generation = ++m_generation;
    if (m_url.isEmpty()) {
        setState("none");
        return;
    }
    setState("checking");
    m_probe(QUrl(m_url), [this, generation](bool answered) {
        if (generation == m_generation)
            setState(answered ? "reachable" : "unreachable");
    });
}

bool Preview::copyAddress() {
    if (m_url.isEmpty())
        return false;
    m_copier(m_url);
    return true;
}

bool Preview::openExternal() {
    // The same filter as the links of the texts: the address is made from the worktree's .env.local.
    return Links::allowed(QUrl(m_url)) && m_opener(QUrl(m_url));
}

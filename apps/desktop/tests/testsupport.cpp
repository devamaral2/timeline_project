#include "testsupport.h"

#include "layoutguard.h"

#include <QFile>
#include <QCoreApplication>
#include <QPointer>
#include <QQmlContext>
#include <QQuickItem>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QTcpSocket>
#include <QTest>

namespace testsupport {

bool write(const QString &path, const QByteArray &contents) {
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

int lines(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.readAll().count('\n') : 0;
}

bool alive(qint64 pid) {
    if (pid <= 0)
        return false;
    QFile stat(QStringLiteral("/proc/%1/stat").arg(pid));
    if (!stat.open(QIODevice::ReadOnly))
        return false;
    const QByteArray text = stat.readAll();
    const qsizetype close = text.lastIndexOf(')');
    if (close < 0 || close + 2 >= text.size())
        return false;
    const char state = text.at(close + 2);
    return state != 'Z' && state != 'X';
}

QQuickItem *item(QQuickItem *from, const QString &name) {
    for (auto *child : from->childItems()) {
        if (child->objectName() == name)
            return child;
        if (auto *found = item(child, name))
            return found;
    }
    return nullptr;
}

QString fakeHyprctl(const QString &directory) {
    const QString command = directory + "/hyprctl";
    write(command, "#!/bin/bash\necho >> '" + directory.toUtf8() + "/calls'\ncat '" + directory.toUtf8()
                       + "/response.json'\n");
    QFile::setPermissions(command, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return command;
}

namespace {

// A dark Omarchy palette in colors.toml's own format.
const char *kPalette = R"toml(accent = "#FFD60A"
background = "#111215"
foreground = "#f2f2f0"
selection = "#262932"
color1 = "#f87171"
color3 = "#f59e0b"
color4 = "#60a5fa"
color5 = "#bab5f5"
color6 = "#34cfc4"
)toml";

QString languageFile(const QTemporaryDir &dir) {
    return dir.filePath("language");
}

// Warnings the engine prints rather than signals (a failed binding in a
// component loaded later, a Qt Quick Controls complaint).
QStringList *g_warnings = nullptr;
QtMessageHandler g_previousHandler = nullptr;

void collect(QtMsgType type, const QMessageLogContext &context, const QString &message) {
    if (g_warnings && (type == QtWarningMsg || type == QtCriticalMsg)
        && (message.contains(".qml") || message.contains("QML ") || message.contains("Qt Quick")))
        *g_warnings << message;
    else if (g_previousHandler)
        g_previousHandler(type, context, message);
}

} // namespace

// The models of the window: nothing is looked at until a test asks, downloads may use 127.0.0.1 and nothing is short of room, and the
// computer has the memory of a big one (what fits is the rule's own business, tested in modelfit_tests).
static ModelLibrary::Options libraryOptions(const QString &packageFolder) {
    ModelLibrary::Options options;
    options.install.folder = packageFolder;
    options.checkProgram = false;
    options.policy.allowLoopbackHttp = true;
    options.policy.reserveBytes = 0;
    options.policy.retryDelayMs = 20;
    options.policy.progressMs = 0;
    options.policy.freeSpace = [](const QString &) { return qint64(1) << 40; };
    options.memory = [] {
        Memory memory;
        memory.ramTotal = 64LL << 30;
        memory.ramAvailable = 48LL << 30;
        return memory;
    };
    options.install.policy = options.policy;
    // The program is never fetched from the internet here: the pinned packages, at a port nobody listens on.
    options.install.arch = QStringLiteral("x86_64");
    options.install.gpu = 0;
    options.install.vulkan = 0;
    options.install.urlOf = [](const LlamaPackage &package) { return QUrl(QStringLiteral("http://127.0.0.1:9/") + package.file); };
    return options;
}

// The Material style must be chosen before the first window exists.
static QDir preparedDir(const QTemporaryDir &dir) {
    QDir(dir.path()).mkpath("theme");
    write(dir.filePath("theme/colors.toml"), kPalette);
    write(languageFile(dir), "en\n");
    return QDir(dir.path());
}

Harness::Harness(bool startHidden)
    : theme((preparedDir(dir), dir.path())),
      translator(languageFile(dir)),
      api("https://fake.invalid"),
      settings(dir.filePath("settings.ini"), QSettings::IniFormat),
      session(&api, &store, &settings, "https://fake.invalid"),
      chat(&api, &session, &workspace),
      worktree(&runner, &workspace, &settings, {"/repos"}),
      threads(&api, &workspace, &session),
      tasks(&api, &workspace, &session),
      files(&runner, &worktree),
      terminal(&runner, &worktree, &workspace),
      preview(&worktree),
      agenda(&api, &workspace, &session),
      artifacts(&api, &workspace, &session),
      inspector(&api, &workspace, &chat),
      claudeFolder(dir.path()),
      claudeStore(claudeFolder.data(), claudeFolder.proc(), &workspace),
      claudeJson(dir.filePath("claude.json")),
      claudeOpen(claudeJson, &chat, &workspace, &settings),
      modelLibrary(&modelHost, libraryOptions(dir.filePath("llama-package"))),
      folderLinks(&session, &workspace, &settings),
      newChat(&api, &session, &chat, &workspace, &settings, &folderLinks),
      fileMentions(&runner),
      localChats(&api, &session, &workspace, &settings),
      marks(&api, &session, &settings),
      autostartFile(dir.filePath("autostart/candeia.desktop")),
      background({true, startHidden, false, autostartFile, "/usr/bin/candeia"}, &settings) {
    chat.picker()->setSettings(&settings);
    chat.setLocalReporter(&localChats); // ticket 288
    chat.setFolderLinks(&folderLinks);
    newChat.setOpener(&claudeOpen);
    newChat.setMachineId(QStringLiteral("00000000-0000-4000-8000-0000000000aa")); // the id of this computer, as main.cpp gives it
    claudeOpen.setFolderLinks(&folderLinks);
    chat.setClaudeStore(&claudeStore); // ticket 271
    chat.setClaudeCode(&claudeCode); // ticket 272
    chat.setNotifier([this](const QString &title, const QString &body) { notifications << qMakePair(title, body); }); // ticket 274
    folderLinks.setStore(&claudeStore); // ticket 286
    worktree.setFolderLinks(&folderLinks);
    worktree.setPolling(false);
    preview.setProbe([](const QUrl &, std::function<void(bool)> done) { done(false); });
    preview.setCopier([this](const QString &text) { copiedTexts << text; });
    preview.setOpener([this](const QUrl &url) {
        openedUrls << url;
        return true;
    });
    worktree.setProbe([](const QUrl &, std::function<void(bool)> done) { done(false); });
    worktree.setLogOpener([this](const QUrl &url) {
        openedUrls << url;
        return true;
    });
    links.setOpener([this](const QUrl &url) {
        openedUrls << url;
        return true;
    });
    // The style can be chosen once per process, before the first engine loads QML.
    static const bool styled = (QQuickStyle::setStyle("Material"), true);
    Q_UNUSED(styled);
    QCoreApplication::installTranslator(&translator);
    g_warnings = &m_warnings;
    g_previousHandler = qInstallMessageHandler(collect);
    QObject::connect(&m_engine, &QQmlEngine::warnings, &m_engine, [this](const QList<QQmlError> &errors) {
        for (const auto &error : errors)
            m_warnings << error.toString();
    });
    QObject::connect(&translator, &Translator::changed, &m_engine, &QQmlEngine::retranslate);
    QObject::connect(&translator, &Translator::changed, &session, &Session::retranslate);
    QObject::connect(&translator, &Translator::changed, &worktree, &Worktree::retranslate);
    setContext("links", &links);
    setContext("translator", &translator);
    setContext("theme", &theme);
    setContext("backgroundMode", &background);
    setContext("session", &session);
    setContext("workspace", &workspace);
    setContext("chat", &chat);
    setContext("worktree", &worktree);
    setContext("threads", &threads);
    setContext("tasks", &tasks);
    setContext("files", &files);
    setContext("terminal", &terminal);
    setContext("preview", &preview);
    setContext("agenda", &agenda);
    setContext("artifacts", &artifacts);
    setContext("inspector", &inspector);
    setContext("claudeOpen", &claudeOpen);
    setContext("modelLibrary", &modelLibrary);
    setContext("folderLinks", &folderLinks);
    setContext("newChat", &newChat);
    setContext("fileMentions", &fileMentions);
    setContext("markCatalog", &marks);
    api.setAccount({"01USER00000000000000000000", "me@x.io", "Me"}, "right");
}

Harness::~Harness() {
    QCoreApplication::removeTranslator(&translator);
    qInstallMessageHandler(g_previousHandler);
    g_warnings = nullptr;
}

void Harness::setContext(const QString &name, QObject *object) {
    m_engine.rootContext()->setContextProperty(name, object);
}

bool Harness::load() {
    m_engine.load(QUrl("qrc:/Main.qml"));
    if (m_engine.rootObjects().isEmpty()) {
        fprintf(stderr, "Main.qml failed to load:\n%s\n", qPrintable(m_warnings.join(QChar(10))));
        return false;
    }
    m_window = qobject_cast<QQuickWindow *>(m_engine.rootObjects().first());
    if (!m_window)
        return false;
    new LayoutGuard(m_window, m_window);
    if (background.startHidden())
        return !m_window->isVisible();
    m_window->resize(1280, 800);
    if (!QTest::qWaitForWindowExposed(m_window))
        return false;
    m_window->requestActivate();
    return QTest::qWaitForWindowActive(m_window);
}

bool Harness::signIn() {
    store.put({"stored-access", "stored-refresh", "01USER00000000000000000000", "me@x.io", "Me", session.baseUrl()});
    session.restore();
    return QTest::qWaitFor([this] { return session.state() == "signedIn"; }, 5000);
}

bool Harness::writePalette(const QString &toml) {
    return write(dir.filePath("theme/colors.toml"), toml.toUtf8());
}

QQuickItem *Harness::find(const QString &objectName) const {
    return m_window ? item(m_window->contentItem(), objectName) : nullptr;
}

bool Harness::shown(const QString &objectName) const {
    QQuickItem *target = find(objectName);
    for (QQuickItem *up = target; up; up = up->parentItem())
        if (!up->isVisible() || up->opacity() <= 0)
            return false;
    return target != nullptr;
}

// Nobody clicks what was not drawn yet: an item just made is where it belongs only after the next
// frame, so the click waits until it stays in place. A list may be rebuilt meanwhile: the click
// then goes to the same place, where the new item is.
void Harness::click(QQuickItem *target) {
    QPointer<QQuickItem> item(target);
    QPoint at;
    auto centre = [&] { return !item ? at : item->mapToScene(QPointF(item->width() / 2, item->height() / 2)).toPoint(); };
    at = centre();
    for (int still = 0, tries = 0; still < 2 && tries < 30; ++tries) {
        QTest::qWait(17);
        still = centre() == at ? still + 1 : 0;
        at = centre();
    }
    QTest::mouseClick(m_window, Qt::LeftButton, {}, at);
}

void Harness::key(Qt::Key key, Qt::KeyboardModifiers modifiers) {
    QTest::keyClick(m_window, key, modifiers);
}

void Harness::type(const QString &text) {
    for (const QChar ch : text)
        QTest::keyClick(m_window, ch.toLatin1());
}

HttpStub::HttpStub(QObject *parent) : QObject(parent) {
    m_server.listen(QHostAddress::LocalHost, 0);
    connect(&m_server, &QTcpServer::newConnection, this, &HttpStub::accept);
}

QString HttpStub::url() const {
    return "http://127.0.0.1:" + QString::number(m_server.serverPort());
}

QList<HttpStub::Request> HttpStub::requestsTo(const QByteArray &path) const {
    QList<Request> found;
    for (const Request &request : m_requests)
        if (request.path == path)
            found << request;
    return found;
}

void HttpStub::accept() {
    while (QTcpSocket *socket = m_server.nextPendingConnection()) {
        connect(socket, &QTcpSocket::readyRead, this, [this, socket] { read(socket); });
        connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
    }
}

void HttpStub::read(QTcpSocket *socket) {
    QByteArray data = socket->property("buffer").toByteArray() + socket->readAll();
    const int end = int(data.indexOf("\r\n\r\n"));
    if (end < 0) {
        socket->setProperty("buffer", data);
        return;
    }
    const QList<QByteArray> head = data.left(end).split('\n');
    Request request;
    const QList<QByteArray> first = head.first().trimmed().split(' ');
    request.method = first.value(0);
    request.path = first.value(1);
    for (int i = 1; i < head.size(); ++i) {
        const int colon = int(head[i].indexOf(':'));
        if (colon > 0)
            request.headers.insert(head[i].left(colon).trimmed().toLower(), head[i].mid(colon + 1).trimmed());
    }
    const int length = request.headers.value("content-length", "0").toInt();
    if (data.size() - end - 4 < length) {
        socket->setProperty("buffer", data);
        return;
    }
    request.body = data.mid(end + 4, length);
    socket->setProperty("buffer", QByteArray());
    m_requests << request;

    const Response response = m_handler ? m_handler(request) : Response{404, {}, {}};
    QByteArray out = "HTTP/1.1 " + QByteArray::number(response.status) + " X\r\nConnection: close\r\n"
                     "Content-Type: application/json\r\nContent-Length: " + QByteArray::number(response.body.size())
                     + "\r\n";
    for (auto it = response.headers.begin(); it != response.headers.end(); ++it)
        out += it.key() + ": " + it.value() + "\r\n";
    socket->write(out + "\r\n" + response.body);
    socket->disconnectFromHost();
}

} // namespace testsupport

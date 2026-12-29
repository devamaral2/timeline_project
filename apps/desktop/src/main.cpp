// candeia — the Candeia desktop app: threads, tasks, agenda and artifacts of a Candeia server.

#include <QGuiApplication>
#include <QCoreApplication>
#include <QDir>
#include <QFileInfo>
#include <QSessionManager>
#include <QSysInfo>
#include <memory>
#include <QIcon>
#include <QKeySequence>
#include <QProcess>
#include <QQmlContext>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QTemporaryDir>
#include <QTimer>
#include <QUrl>
#include <QtWebEngineQuick/QtWebEngineQuick>

#include <QCommandLineParser>
#include <QSettings>
#include <QStandardPaths>

#include "agenda.h"
#include "appengine.h"
#include "appearance.h"
#include "artifactlist.h"
#include "background.h"
#include "chat.h"
#include "claudecode.h"
#include "claudeopener.h"
#include "newchat.h"
#include "claudestore.h"
#include "demo.h"
#include "fakeapiclient.h"
#include "fakerunner.h"
#include "filementions.h"
#include "filetree.h"
#include "folderlinks.h"
#include "httpapiclient.h"
#include "inspector.h"
#include "links.h"
#include "layoutguard.h"
#include "llamahost.h"
#include "localchatreporter.h"
#include "localmodelclient.h"
#include "modellibrary.h"
#include "agentprograms.h"
#include "machineprograms.h"
#include "machinemodels.h"
#include "machinereporter.h"
#include "remotefolders.h"
#include "remoteturnrunner.h"
#include "markcatalog.h"
#include "codexclient.h"
#include "opencodeclient.h"
#include "preview.h"
#include "privatefiles.h"
#include "processclaudecode.h"
#include "processrunner.h"
#include "session.h"
#include "sessionstore.h"
#include "singleinstance.h"
#include "tasklist.h"
#include "terminal.h"
#include "theme.h"
#include "threadlist.h"
#include "translator.h"
#include "workspace.h"
#include "worktree.h"

int main(int argc, char *argv[]) {
    // Qt WebEngine must be initialised before the QGuiApplication, and only
    // when a real window will show the page. This sets Qt attributes and does
    // not start Chromium: that happens when BrowserWebView.qml makes its view.
    QStringList arguments;
    for (int i = 0; i < argc; ++i)
        arguments << QString::fromLocal8Bit(argv[i]);
    const bool embed = Preview::embedWanted(arguments, qEnvironmentVariable("QT_QPA_PLATFORM"));
    if (embed)
        QtWebEngineQuick::initialize();

    QGuiApplication app(argc, argv);
    app.setApplicationName("candeia");
    app.setApplicationVersion(CANDEIA_VERSION);
    app.setOrganizationName("candeia");

    QCommandLineParser parser;
    parser.setApplicationDescription("Candeia desktop");
    parser.addHelpOption();
    parser.addVersionOption();
    parser.addOption({"demo", "Open on made-up data, without a server."});
    // Demo only, for `omarchy agent look`: open a panel on start (the demo
    // conversation is then the one in front) and optionally expand it.
    parser.addOption({"open-tool", "With --demo: open this right-bar panel on start.", "tool"});
    parser.addOption({"expand", "With --demo: open the panel over the whole chat area."});
    parser.addOption({"open-claude", "With --demo: open a local chat (Claude Code of this computer) in a tab."});
    parser.addOption({"claude-scene", "With --demo: show a local chat being written to (continue, streaming, error, missing, mention, images, commands, models, permission, question, plan, bypass), or one being started (open-options, open-confirm, worktree, worktree-failed).", "scene"});
    parser.addOption({"new-chat", "With --demo: open the new chat flow (the Project to start in) at once."});
    parser.addOption({"fold-right-bar","With --demo: start with the right bar folded to icons."});
    parser.addOption({"background", "Start without a window, for the web and the phone (what the desktop runs at login)."});
    // The desktop passes the candeia:// link that opened the app here. Any site can make one, so nothing in it is read: it only
    // brings the window to the front, as opening the app from the menu does (ADR 0101).
    parser.addPositionalArgument("link", "A candeia:// link: only opens the window.", "[link]");
    parser.process(app);
    const bool demo = parser.isSet("demo");

    // One app per person. The demo, a picture of the window and a run against another server are apps of their own.
    const QString envUrl = qEnvironmentVariable("CANDEIA_URL");
    const bool standalone = demo || qEnvironmentVariableIsSet("OMARCHY_LOOK_SCREENSHOT");
    const bool hidden = parser.isSet("background") && !standalone;
    SingleInstance instance(standalone ? QString() : SingleInstance::socketPath(envUrl));
    if (instance.claim(!hidden) == SingleInstance::Second)
        return 0;
    // Closing the window is decided in Main.qml: it hides it, or quits.
    app.setQuitOnLastWindowClosed(false);

    // Matches the window to candeia.desktop, so the compositor (Wayland app_id)
    // and the launcher pick up the installed icon. The compiled-in copy covers
    // a run from build/, and needs qt6-svg's icon engine.
    app.setDesktopFileName("candeia");
    app.setWindowIcon(QIcon::fromTheme("candeia", QIcon(":/candeia.svg")));

    QQuickStyle::setStyle("Material");

    // Installed before anything is translated, and every qsTr() binding is
    // re-evaluated when the Omarchy language changes.
    Translator translator({}, ":/i18n", nullptr, Translator::systemLanguage());
    app.installTranslator(&translator);

    Theme::loadFonts();
    Theme theme;
    // The design system's light or dark theme, as the desktop asks (light without a preference, like
    // the web). $CANDEIA_THEME (light, dark or black) fixes one.
    Appearance appearance;
    const QString fixedTheme = qEnvironmentVariable("CANDEIA_THEME");
    if (fixedTheme.isEmpty()) {
        QObject::connect(&appearance, &Appearance::changed, &theme, [&] {
            theme.setScheme(appearance.scheme() == Appearance::PrefersDark ? Theme::Dark : Theme::Light);
        });
        appearance.start();
    } else {
        theme.setScheme(fixedTheme == "dark" ? Theme::Dark : fixedTheme == "black" ? Theme::Black : Theme::Light);
    }
    // What is not a control (plain Text) takes the application's font.
    const QFont desktopFont = app.font();
    auto useFont = [&] {
        QFont font = desktopFont;
        if (theme.designSystem())
            font.setFamily(theme.sans());
        if (font != app.font())
            app.setFont(font);
    };
    QObject::connect(&theme, &Theme::changed, &app, useFont);
    useFont();
    Workspace workspace;

    // The server address is CANDEIA_URL, else the last one used, else the main
    // checkout's gateway. `--demo` swaps the server and the keyring for fakes.
    QSettings settings;
    // The folders linked to projects and the chat text not yet sent are in it: the user's alone.
    if (!keepPrivate(settings.fileName()))
        qWarning("Could not make the settings private: %s", qUtf8Printable(settings.fileName()));
    std::unique_ptr<ApiClient> api;
    std::unique_ptr<SessionStore> store;
    QString url = envUrl;
    if (demo) {
        auto fake = std::make_unique<FakeApiClient>(Demo::kUrl);
        auto memory = std::make_unique<MemorySessionStore>();
        Demo::seed(*fake, *memory);
        api = std::move(fake);
        store = std::move(memory);
        url = Demo::kUrl;
    } else {
        api = std::make_unique<HttpApiClient>(Session::kDefaultUrl);
        store = std::make_unique<SecretToolSessionStore>();
    }
    // The worktree of the conversation in front: git and files through a
    // LocalRunner (a made-up computer with --demo), repositories searched under
    // CANDEIA_REPOS or ~/Documents/projects, ~/Work and ~/Projects.
    std::unique_ptr<LocalRunner> runner;
    FakeLocalRunner *demoRunner = nullptr;
    if (demo) {
        auto fakeRunner = std::make_unique<FakeLocalRunner>();
        Demo::seedRunner(*fakeRunner);
        Demo::seedTools(*fakeRunner);
        demoRunner = fakeRunner.get();
        runner = std::move(fakeRunner);
    } else {
        runner = std::make_unique<ProcessRunner>();
    }
    Worktree worktree(runner.get(), &workspace, &settings,
                      demo ? QStringList{Demo::kReposRoot} : Worktree::defaultSearchRoots());
    if (demo)
        worktree.setProbe(Demo::probe);
    Session session(api.get(), store.get(), &settings, url);
    QObject::connect(&translator, &Translator::changed, &session, &Session::retranslate);
    QObject::connect(&translator, &Translator::changed, &worktree, &Worktree::retranslate);
    ThreadList threads(api.get(), &workspace, &session);
    TaskList tasks(api.get(), &workspace, &session);
    // Ticket 266: the file tree, the console and the browser preview follow the worktree.
    FileTree files(runner.get(), &worktree);
    Terminal terminal(runner.get(), &worktree, &workspace);
    Preview preview(&worktree);
    preview.setEmbedAvailable(embed);
    if (demo)
        preview.setProbe(Demo::probe);
    Agenda agenda(api.get(), &workspace, &session);
    ArtifactList artifacts(api.get(), &workspace, &session);
    LlamaHost llamaHost; // before the chat: its conversations give the program back when they go, so it has to outlive them
    // Ticket #531: the models of this computer, downloaded, checked and deleted here. `--demo` downloads nothing: it has no room to.
    ModelLibrary::Options libraryOptions;
    QTemporaryDir demoLibraryRoot; // the program's folder of `--demo` is thrown away: the real one is never looked at
    if (demo) {
        libraryOptions.install.folder = demoLibraryRoot.filePath("llama");
        libraryOptions.policy.freeSpace = [](const QString &) { return qint64(0); };
        libraryOptions.install.policy.freeSpace = libraryOptions.policy.freeSpace;
        libraryOptions.checkProgram = false;
    }
    ModelLibrary modelLibrary(&llamaHost, libraryOptions);
    Chat chat(api.get(), &session, &workspace);
    chat.picker()->setSettings(demo ? nullptr : &settings); // the favourite models of this computer
    Inspector inspector(api.get(), &workspace, &chat);
    // Ticket 270: what Claude Code keeps on this machine ($CLAUDE_CONFIG_DIR or
    // ~/.claude): the sessions of the local chats and the recent folders. `--demo`
    // reads a made-up folder instead and never the real one.
    std::unique_ptr<QTemporaryDir> demoClaudeRoot;
    Demo::ClaudeFolder demoClaude;
    if (demo) {
        demoClaudeRoot = std::make_unique<QTemporaryDir>();
        demoClaude = Demo::seedClaudeSessions(demoClaudeRoot->path());
    }
    ClaudeStore claudeStore(demo ? demoClaude.dataDir : ClaudeStore::defaultDataDir(),
                            demo ? demoClaude.procRoot : QString("/proc"), &workspace);
    chat.setClaudeStore(&claudeStore);
    // Ticket 272: the `claude` of this machine ($CANDEIA_CLAUDE, else PATH); `--demo` has a
    // fake that never starts it.
    ProcessClaudeCode realClaude;
    FakeClaudeCode fakeClaude;
    chat.setClaudeCode(demo ? static_cast<ClaudeCode *>(&fakeClaude) : &realClaude);
    // Spec #501, ticket #528: the OpenCode of this machine ($CANDEIA_OPENCODE, else PATH), behind the same chat. `--demo` has none.
    OpenCodeClient realOpenCode;
    if (!demo)
        chat.setAgentClient(&realOpenCode);
    // Ticket 529: the Codex of this machine ($CANDEIA_CODEX, else PATH), over `codex app-server`. `--demo` has none.
    CodexClient realCodex;
    if (!demo)
        chat.setAgentClient(&realCodex);
    // Spec #524, ticket #530: a model that runs on this computer, by `llama-server` ($CANDEIA_LLAMA_SERVER, else PATH). `--demo` has none.
    LocalModelClient localModels(&llamaHost);
    if (!demo)
        chat.setAgentClient(&localModels);
    // Ticket 274: a turn that ends, or a question, while the window is inactive reaches the user
    // through the desktop's notifications (`--demo` shows none).
    const auto notify = [](const QString &title, const QString &body) {
        QProcess::startDetached("notify-send", {"--app-name=Candeia", "--icon=candeia", "--", title, body});
    };
    if (!demo)
        chat.setNotifier(notify);
    // Ticket 277: what is asked before a local chat starts. `--demo` reads a made-up
    // `.claude.json`, never the user's.
    ClaudeOpener claudeOpen(demo ? demoClaude.dataDir + "/.claude.json" : ClaudeOpener::claudeJsonPath(), &chat,
                            &workspace, &settings);
    if (demo)
        Demo::seedOpenFolder(claudeOpen);
    // Ticket 286: the folders linked to projects, kept in the local settings per server and user.
    // `--demo` keeps its made-up links in a file of its own that is thrown away, never in the user's.
    std::unique_ptr<QTemporaryDir> demoLinksRoot;
    std::unique_ptr<QSettings> demoLinks;
    if (demo) {
        demoLinksRoot = std::make_unique<QTemporaryDir>();
        demoLinks = std::make_unique<QSettings>(demoLinksRoot->filePath("links.ini"), QSettings::IniFormat);
    }
    FolderLinks folderLinks(&session, &workspace, demo ? demoLinks.get() : &settings);
    folderLinks.setStore(&claudeStore);
    worktree.setFolderLinks(&folderLinks);
    if (demo)
        Demo::seedFolderLinks(folderLinks, session);
    // Ticket 285: the new chat flow (the left bar's icon, the "+" and Alt+T).
    NewChat newChat(api.get(), &session, &chat, &workspace, &settings, &folderLinks);
    // Ticket 288: a project with a folder is a chat with the `claude` of this computer, reported to
    // the API as it goes. `--demo` keeps what is not sent in its throwaway file.
    LocalChatReporter localChats(api.get(), &session, &workspace, demo ? demoLinks.get() : &settings);
    chat.setLocalReporter(&localChats);
    // Ticket 526: this computer and the programs it can talk to, told to the API on sign-in, when one
    // changes and on a heartbeat (the web lists the person's computers). `--demo` has no real computer to tell.
    // The report carries the models of the computer too, and brings what the person asked of them from the web (ticket #532).
    std::unique_ptr<MachineModels> machineModels;
    std::unique_ptr<MachineReporter> machines;
    std::unique_ptr<RemoteTurnRunner> remoteTurns; // declared after what it uses: it ends first
    std::unique_ptr<RemoteFolders> remoteFolders;
    if (!demo) {
        QString systemUser = qEnvironmentVariable("USER", qEnvironmentVariable("LOGNAME"));
        if (systemUser.isEmpty())
            systemUser = QDir::home().dirName();
        const QList<MachineProgram> programs = MachinePrograms::reported([&chat](const QString &id) { return chat.clientOf(id); });
        machines = std::make_unique<MachineReporter>(
            api.get(), &session, &settings,
            MachineReporter::Identity{QSysInfo::machineHostName(), systemUser, QCoreApplication::applicationVersion()},
            programs);
        machineModels = std::make_unique<MachineModels>(&modelLibrary);
        machines->setModels(machineModels.get());
        machines->setLinks(&folderLinks);
        // ADR 0093: the turns of the models of this computer are told with this computer's id, and the orders the person gives from the
        // web come from here.
        localChats.setMachineId(machines->machineId());
        remoteTurns = std::make_unique<RemoteTurnRunner>(api.get(), &session, &llamaHost, &localChats, machines->machineId());
        remoteTurns->setHolds([&chat](const QString &sessionId) { return chat.holdsLocalSession(sessionId); });
        // ADR 0102: the same poll brings what the person asks of the folders of this computer from the web or the phone.
        remoteFolders = std::make_unique<RemoteFolders>(api.get(), &session, &folderLinks, machines->machineId());
        QObject::connect(remoteTurns.get(), &RemoteTurnRunner::folderRequested, remoteFolders.get(), &RemoteFolders::handle);
    }
    chat.setFolderLinks(&folderLinks);
    newChat.setOpener(&claudeOpen);
    claudeOpen.setFolderLinks(&folderLinks);
    // A model that finishes downloading, or is deleted, shows in (or leaves) the dialog that asks which one answers, with no restart.
    QObject::connect(&modelLibrary, &ModelLibrary::readyChanged, &claudeOpen, &ClaudeOpener::refreshModels);
    // Ticket 276: the `@` of a Claude Code Session lists the files of its folder (git, on the runner).
    FileMentions fileMentions(runner.get());
    // Ticket 298: the drawings of the project mark, from the server, with a copy in the cache folder
    // for the next start. `--demo` keeps its copy in the file that is thrown away.
    const QString markCacheFile = QStandardPaths::writableLocation(QStandardPaths::CacheLocation) + "/mark-catalog.ini";
    if (!demo && !keepPrivate(markCacheFile))
        qWarning("Could not make the cached catalog private: %s", qUtf8Printable(markCacheFile));
    QSettings markCache(markCacheFile, QSettings::IniFormat);
    MarkCatalog markCatalog(api.get(), &session, demo ? demoLinks.get() : &markCache);

    // ADR 0101: started by the desktop at login and alive with the window closed, so the web reaches this computer.
    Background::Options backgroundOptions;
    backgroundOptions.available = !standalone && envUrl.isEmpty();
    backgroundOptions.startHidden = hidden;
    backgroundOptions.executable = QCoreApplication::applicationFilePath();
    backgroundOptions.installed = QFileInfo(QStandardPaths::findExecutable("candeia")).canonicalFilePath()
                                  == QFileInfo(backgroundOptions.executable).canonicalFilePath();
    backgroundOptions.autostartFile = Background::defaultAutostartFile();
    Background background(backgroundOptions, &settings);
    background.setNotifier(notify);
    QObject::connect(&session, &Session::stateChanged, &background, [&] {
        if (session.state() == "signedIn")
            background.signedIn();
    });
    QObject::connect(&app, &QGuiApplication::commitDataRequest, &background, &Background::setEnding, Qt::DirectConnection);

    Links links; // the only way a link of a text reaches the system
    AppEngine engine;
    engine.rootContext()->setContextProperty("links", &links);
    QObject::connect(&translator, &Translator::changed, &engine, &QQmlEngine::retranslate);
    engine.rootContext()->setContextProperty("translator", &translator);
    engine.rootContext()->setContextProperty("theme", &theme);
    engine.rootContext()->setContextProperty("backgroundMode", &background);
    engine.rootContext()->setContextProperty("session", &session);
    engine.rootContext()->setContextProperty("workspace", &workspace);
    engine.rootContext()->setContextProperty("worktree", &worktree);
    engine.rootContext()->setContextProperty("threads", &threads);
    engine.rootContext()->setContextProperty("tasks", &tasks);
    engine.rootContext()->setContextProperty("files", &files);
    engine.rootContext()->setContextProperty("terminal", &terminal);
    engine.rootContext()->setContextProperty("preview", &preview);
    engine.rootContext()->setContextProperty("agenda", &agenda);
    engine.rootContext()->setContextProperty("artifacts", &artifacts);
    engine.rootContext()->setContextProperty("chat", &chat);
    engine.rootContext()->setContextProperty("inspector", &inspector);
    engine.rootContext()->setContextProperty("claudeOpen", &claudeOpen);
    engine.rootContext()->setContextProperty("modelLibrary", &modelLibrary);
    engine.rootContext()->setContextProperty("folderLinks", &folderLinks);
    engine.rootContext()->setContextProperty("newChat", &newChat);
    engine.rootContext()->setContextProperty("fileMentions", &fileMentions);
    engine.rootContext()->setContextProperty("markCatalog", &markCatalog);
    engine.load(QUrl("qrc:/Main.qml"));
    if (engine.rootObjects().isEmpty())
        return 1;
    auto *mainWindow = qobject_cast<QQuickWindow *>(engine.rootObjects().constFirst());
    LayoutGuard layoutGuard(mainWindow);
    QObject::connect(&instance, &SingleInstance::showRequested, &background, [&, mainWindow] {
        // An update replaced the program while this one was running with no window: the new one takes its place.
        const bool replaced = QFile::symLinkTarget("/proc/self/exe").endsWith(" (deleted)");
        if (replaced && mainWindow && !mainWindow->isVisible() && chat.claudeRunningCount() == 0
            && QFileInfo(backgroundOptions.executable).isExecutable()) {
            instance.release();
            if (QProcess::startDetached(backgroundOptions.executable, {})) {
                chat.requestQuit();
                return;
            }
            instance.claim(false);
        }
        emit background.showRequested();
    });
    session.restore();
    // `--demo` opens two made-up conversations: one running, then a finished one
    // with its trace open, so a look shows tabs, turns and trace.
    if (demo)
        Demo::openConversations(workspace, chat);
    if (demo && parser.isSet("open-tool")) {
        const Project front = Demo::conversationProject();
        workspace.setActiveConversation(Demo::kConversationId, front.name, front.personal, {}, front.glyph,
                                        front.hue);
        if (parser.value("open-tool") == "files")
            Demo::scriptFiles(files);
        if (parser.value("open-tool") == "terminal" && demoRunner)
            Demo::scriptTerminal(terminal, *demoRunner);
        workspace.openTool(parser.value("open-tool"));
        workspace.setDrawerExpanded(parser.isSet("expand"));
    }

    if (demo && parser.isSet("open-claude")) {
        // With the edit and the test run open, so a look shows a diff and a command's output.
        Demo::openLocalChat(chat);
        chat.toggleEntry("d1000000-0000-4000-8000-000000000001", "toolu_demo_edit");
        chat.toggleEntry("d1000000-0000-4000-8000-000000000001", "toolu_demo_bash");
    }
    if (demo && parser.isSet("claude-scene")
        && !Demo::scriptOpenScene(parser.value("claude-scene"), claudeOpen, fakeClaude))
        Demo::scriptClaudeScene(parser.value("claude-scene"), chat, fakeClaude);
    if (demo && parser.isSet("new-chat"))
        workspace.setNewChatOpen(true);
    if (demo && parser.isSet("fold-right-bar"))
        workspace.setRightBarCollapsed(true);

    // `omarchy agent look app` runs the app offscreen with these set, to see
    // the window without a display: size it to OMARCHY_LOOK_SIZE when given,
    // press the keys in OMARCHY_LOOK_KEYS through the window's Shortcuts,
    // save it once it has settled, and quit.
    if (const QString shot = qEnvironmentVariable("OMARCHY_LOOK_SCREENSHOT"); !shot.isEmpty()) {
        const QStringList size = qEnvironmentVariable("OMARCHY_LOOK_SIZE").split('x');
        if (auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().constFirst()); window && size.size() == 2)
            window->resize(size[0].toInt(), size[1].toInt());
        const QStringList keys = qEnvironmentVariable("OMARCHY_LOOK_KEYS").split(' ', Qt::SkipEmptyParts);
        for (int i = 0; i < keys.size(); ++i) {
            QTimer::singleShot(800 + i * 300, &app, [&engine, key = QKeySequence(keys[i])] {
                for (QObject *shortcut : engine.rootObjects().constFirst()->findChildren<QObject *>()) {
                    if (qstrcmp(shortcut->metaObject()->className(), "QQuickShortcut") == 0
                        && shortcut->property("enabled").toBool()
                        && QKeySequence(shortcut->property("sequence").toString()) == key) {
                        QMetaObject::invokeMethod(shortcut, "activated");
                        break;
                    }
                }
            });
        }
        const int delay = qEnvironmentVariableIsSet("OMARCHY_LOOK_DELAY_MS") ? qEnvironmentVariableIntValue("OMARCHY_LOOK_DELAY_MS") : 1500;
        QTimer::singleShot(800 + keys.size() * 300 + delay, &app, [&engine, shot] {
            if (auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().constFirst()))
                window->grabWindow().save(shot);
            QCoreApplication::quit();
        });
    }

    return app.exec();
}

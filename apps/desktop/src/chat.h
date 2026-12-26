#pragma once

#include <QAbstractListModel>
#include <QHash>
#include <QObject>
#include <QPointer>
#include <QSet>
#include <QTimer>
#include <QVariantList>
#include <QVariantMap>
#include <functional>

#include <QImage>
#include <QUrl>
#include <functional>

#include "agentsession.h"
#include "apiclient.h"
#include "chatrules.h"
#include "imageattach.h"
#include "modelpicker.h"
#include "session.h"
#include "workspace.h"

class AgentClient;
class ClaudeCode;
class ClaudeConversation;
class AgentSession;
class ClaudeStore;
class ClaudeTranscriptFollower;
class FolderLinks;
class LocalChatReporter;

// The turns of the conversation in front, one row each. The rows are updated
// in place while a turn runs, so the stream keeps its delegates and scroll
// position. The single role `turn` is the map Chat builds (see
// Chat::activeTurns).
class TurnModel : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(int count READ rowCount NOTIFY countChanged)

public:
    explicit TurnModel(QObject *parent = nullptr) : QAbstractListModel(parent) {}

    int rowCount(const QModelIndex &parent = {}) const override { return parent.isValid() ? 0 : int(m_turns.size()); }
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override { return {{Qt::UserRole, "turn"}}; }

    void setTurns(const QVariantList &turns);

signals:
    void countChanged();

private:
    QVariantList m_turns;
};

// The chat column: the open conversations as tabs, the turns of the one in
// front, and the composer that sends the next message. C++ owns all of it; QML
// draws `tabs`, `turnsModel` and the composer properties and calls the
// invokables.
//
// Wiring through Workspace (the bus, never other tickets' objects):
// newTabRequested / closeTabRequested / conversationRequested /
// attachRequested come in; setActiveConversation, notifyTasksChanged and the
// reference buttons (openArtifact / openTool, called from QML) go out.
//
// Later tickets read the front conversation through `activeRequest` and
// `activeTurns` (see Turn::toVariant: steps, trace.entries, entities, answeredBy).
class Chat : public QObject {
    Q_OBJECT
    // Tabs: [{key, id, title, running, active, projectName, personal, projectGlyph, projectHue, route}].
    Q_PROPERTY(QVariantList tabs READ tabs NOTIFY tabsChanged)
    Q_PROPERTY(QString activeKey READ activeKey NOTIFY activeChanged)
    Q_PROPERTY(int activeIndex READ activeIndex NOTIFY activeChanged)
    // The front conversation. Empty id for an empty (not yet sent) tab.
    Q_PROPERTY(QString activeConversationId READ activeConversationId NOTIFY activeChanged)
    Q_PROPERTY(QVariantMap activeRequest READ activeRequest NOTIFY activeChanged)
    Q_PROPERTY(QVariantList activeTurns READ activeTurns NOTIFY activeChanged)
    Q_PROPERTY(bool activeRunning READ activeRunning NOTIFY activeChanged)
    // True while the front conversation is being read for the first time.
    Q_PROPERTY(bool activeLoading READ activeLoading NOTIFY activeChanged)
    Q_PROPERTY(QObject *turnsModel READ turnsModel CONSTANT)
    // Every tab is a chat task's. This says what answers it: "task" (the Candeia's
    // server, read from the API) or "claude" (the Claude Code of this computer: a
    // local chat, whose engine is a Claude Code Session, ticket 271).
    Q_PROPERTY(QString activeKind READ activeKind NOTIFY activeChanged)
    // The Claude Code Session of the tab in front ({} for a task): id, title, cwd,
    // folderLabel, branch, open, status (busy|idle|waiting), origin
    // (terminal|claudeApp|candeia|sdk|other), pid, known (it is on this computer),
    // loading (the history is still being read), banner (open somewhere that
    // is not this app: the strip says where), readOnly (open elsewhere, or no
    // client), openElsewhere, canContinueHere (a copy can be made here), live (the
    // process: none|starting|idle|running|ended), running, queue [{uuid, text}],
    // error ({kind, detail, command, turnId, retryable} or {}), usage (see
    // ClaudeLiveSession::usage), setup ("" | "checking" | "missing" | "notLoggedIn"),
    // forked, and (ticket 277) fresh (made here and not saved yet), worktree (it asked for a new
    // one), opening (a local model is being loaded), creatingWorktree (Claude Code is making it and says nothing meanwhile), startError
    // ({kind: worktree|worktreeTimeout|missing|process, detail} or {}: the process could not be
    // started before any message).
    Q_PROPERTY(QVariantMap activeClaude READ activeClaude NOTIFY claudeChanged)
    // What the composer reads of the front Claude tab without checking keys: its folder ("" for a
    // chat task) and the messages waiting for the CLI (empty for a chat task).
    Q_PROPERTY(QString claudeCwd READ claudeCwd NOTIFY claudeChanged)
    Q_PROPERTY(QVariantList claudeQueue READ claudeQueue NOTIFY claudeChanged)
    Q_PROPERTY(bool claudeHasQueue READ claudeHasQueue NOTIFY claudeChanged)
    // Ticket 272: a Claude Code Session is written to through the live `claude`.
    // Closing a tab or the app with a turn running asks first: {} when nothing is
    // pending, else {kind: "tab"|"app", title, count}. confirmClose() / dismissClose().
    Q_PROPERTY(QVariantMap closeConfirm READ closeConfirm NOTIFY closeConfirmChanged)
    // How many Claude Code Sessions have a turn running (the app asks before it quits).
    Q_PROPERTY(int claudeRunningCount READ claudeRunningCount NOTIFY tabsChanged)

    // Composer (of the front tab).
    Q_PROPERTY(QString draft READ draft WRITE setDraft NOTIFY draftChanged)
    // What answers in the front tab: "steps" (the assistant), "model" (model mode) or "local" (a computer: this one's program, or a
    // model of any computer of the person). In a new conversation it is where the next message goes.
    Q_PROPERTY(QString route READ route NOTIFY composerChanged)
    // Which model answers, and the sheet it is chosen in; the same choice as on the web (modelpicker.h).
    Q_PROPERTY(QObject *picker READ pickerObject CONSTANT)
    // A conversation of a computer that cannot be written to from here: that computer is off, or its model is not there.
    Q_PROPERTY(bool elsewhere READ elsewhere NOTIFY composerChanged)
    // The program that answers the local chat in front (a row of AgentPrograms: "claude", "opencode"), "" for a tab that is no
    // local chat. A chat read from the list is the program its report names.
    Q_PROPERTY(QString activeProgram READ activeProgram NOTIFY composerChanged)
    // [{id, name}]
    Q_PROPERTY(QVariantList chips READ chips NOTIFY composerChanged)
    Q_PROPERTY(bool canSend READ canSend NOTIFY composerChanged)
    Q_PROPERTY(bool sending READ sending NOTIFY composerChanged)
    // "" | "tooLong" | "modelOff" | "forbidden" | "invalid" | "unavailable" | "sensitive" | "refused" | "machineGone" | "notAVideo"
    Q_PROPERTY(QString sendError READ sendError NOTIFY composerChanged)
    // The server's own words for a refusal only it can explain ("sensitive", "refused"), else empty.
    Q_PROPERTY(QString sendErrorText READ sendErrorText NOTIFY composerChanged)
    // What the chat did with a message that asks nothing of an agent (a mode entered or left, a video queued); empty for nothing.
    Q_PROPERTY(QString notice READ notice NOTIFY composerChanged)
    Q_PROPERTY(int maxTextLength READ maxTextLength CONSTANT)
    Q_PROPERTY(QVariantList attachChoices READ attachChoices NOTIFY attachChoicesChanged)
    Q_PROPERTY(bool attachLoading READ attachLoading NOTIFY attachChoicesChanged)
    // Ticket 275: the `/` list of the Claude tab in front: {active, loading, query,
    // index, items: [{name, label, insert, description, argumentHint, hasArgument,
    // source, plugin, kind, aliases}]}. Active while the draft is `/` and letters, the
    // session announced its commands (or is about to), something matches and Esc did
    // not close it.
    Q_PROPERTY(QVariantMap claudeSlash READ claudeSlash NOTIFY composerChanged)
    // The model and effort chips of the Claude tab in front: {announced, models: [{value,
    // name, description, current}], model: {value, name}, efforts: [level], effort,
    // restarting}.
    Q_PROPERTY(QVariantMap claudeModelInfo READ claudeModelInfo NOTIFY composerChanged)
    // Ticket 276: the pictures attached to the message of a Claude Code Session being written,
    // [{id, name, preview (a data: URL), width, height}], and why the last one was refused
    // ("" | "notAnImage" | "tooMany").
    Q_PROPERTY(QVariantList images READ images NOTIFY composerChanged)
    Q_PROPERTY(QString imageError READ imageError NOTIFY composerChanged)

public:
    // The server's limit of a chat message (CHAT_TEXT_MAX_LENGTH in packages/contracts).
    static constexpr int kMaxTextLength = 12000;
    int maxTextLength() const { return kMaxTextLength; }

    Chat(ApiClient *api, Session *session, Workspace *workspace, QObject *parent = nullptr);

    QVariantList tabs() const { return m_tabsVariant; }
    QString activeKey() const;
    int activeIndex() const { return m_active; }
    QString activeConversationId() const;
    QVariantMap activeRequest() const { return m_activeRequest; }
    QVariantList activeTurns() const { return m_activeTurns; }
    bool activeRunning() const;
    bool activeLoading() const;
    QObject *turnsModel() { return &m_turnsModel; }
    QString activeKind() const;
    QVariantMap activeClaude() const { return m_activeClaude; }
    QVariantMap closeConfirm() const { return m_closeConfirm; }
    int claudeRunningCount() const;

    QString draft() const;
    void setDraft(const QString &text);
    QString route() const;
    QString activeProgram() const;
    // How the window says a program: "Claude Code", "Claude (local)" (a chat task of it), the command that signs in to it.
    // A program this build does not know is its own id.
    Q_INVOKABLE QString programName(const QString &program) const;
    Q_INVOKABLE QString programLabel(const QString &program) const;
    Q_INVOKABLE QString programLoginCommand(const QString &program) const;
    // What to run in a terminal to update the program ("" when none is offered).
    Q_INVOKABLE QString programUpdateCommand(const QString &program) const;
    QObject *pickerObject() const { return m_picker; }
    ModelPicker *picker() const { return m_picker; }
    bool elsewhere() const;
    QVariantList chips() const;
    bool canSend() const;
    bool sending() const;
    QString sendError() const;
    QString sendErrorText() const;
    QString notice() const;
    QVariantList attachChoices() const { return m_attachChoices; }
    bool attachLoading() const { return m_attachLoading; }
    QVariantMap claudeSlash() const;
    QVariantMap claudeModelInfo() const;
    QString claudeCwd() const { return m_activeClaude.value("cwd").toString(); }
    QVariantList claudeQueue() const { return m_activeClaude.value("queue").toList(); }
    bool claudeHasQueue() const { return !claudeQueue().isEmpty(); }

    // How often the open, running conversations are read (1 s; tests shorten it).
    void setPollInterval(int milliseconds);
    // The conversation's project changed (the server moved it): the tab, the
    // tab strip and the workspace follow at once, without waiting for a poll.
    void setConversationProject(const QString &conversationId, const Project &project);
    int pollInterval() const { return m_poll.interval(); }
    // While the window is inactive a running turn is still followed, only
    // slower (5 s; tests shorten it), and read again at once on return.
    void setInactivePollInterval(int milliseconds);

    // ---- Tabs ----
    // A new empty tab in front, always (even while other turns run).
    Q_INVOKABLE void newTab();
    // Ticket 285: the new chat flow's result. A tab of a chat task that will start in `project`
    // (its first message carries the project's id), in front: the empty front tab when nobody
    // typed in it, else a new one. Returns the tab's key. `folder` (ticket 286) is the folder of this
    // computer linked to the project that the chat is for ("" when it has none, or it is gone): the
    // tab keeps it (`tabs()` entry `folder`) for the chat that runs Claude Code there (ticket 288).
    QString openNewChat(const Project &project, const QString &folder = {});
    Q_INVOKABLE void closeTab(const QString &key);
    Q_INVOKABLE void closeActiveTab();
    Q_INVOKABLE void activate(const QString &key);
    // Opens that conversation's tab, or brings it to the front.
    Q_INVOKABLE void openConversation(const QString &id, const QString &title);

    // The next / previous tab, wrapping round (Ctrl+Tab, Ctrl+Shift+Tab).
    Q_INVOKABLE void nextTab();
    Q_INVOKABLE void previousTab();
    // ---- Claude Code Sessions (ticket 271) ----
    // Where a tab reads the session of its local chat from (its history, folder and whether
    // another program has it); set once by main.cpp (and the test Harness) before any tab.
    void setClaudeStore(ClaudeStore *store);
    // The tab of a session saved on this computer (or open in another program), or brings it to
    // the front; nothing for an id this computer does not hold. With a `project` it is a local
    // chat of it. The app itself resumes sessions through the chat task's id (a local chat
    // reopened from the list); this is for `--demo` and for the tests of the engine.
    void openClaudeSession(const QString &id, const QString &title = {}, const Project &project = {});
    // The conversation of a Claude Code Session tab, for the live process of
    // ticket 272 to feed (the same operations the transcript follower uses).
    ClaudeConversation *claudeConversation(const QString &claudeId) const;
    // The tab's key for a Claude Code Session, "" when none is open.
    QString claudeTabKey(const QString &claudeId) const;

    // ---- Writing to a Claude Code Session (ticket 272) ----
    // The client that starts `claude` (main.cpp and the test Harness set it; without
    // one every session tab stays read only).
    void setClaudeCode(ClaudeCode *code);
    // The client of another program of AgentPrograms (OpenCode): a program with no client is not offered. One client per
    // program; the Claude Code one is made by `setClaudeCode`.
    void setAgentClient(AgentClient *client);
    // The client of a program of this computer, or null when this computer's chat has none.
    AgentClient *clientOf(const QString &program) const;
    // Whether a tab of the window holds that session of a model of this computer (a turn asked from the web must not write its history too).
    bool holdsLocalSession(const QString &sessionId) const;
    // [{id, name, label, executable, loginCommand, startOptions}] of the programs that have a client, in the order of the list.
    QVariantList availablePrograms() const;
    // The live process of a session tab, null until its first message (later tickets
    // read `process()`, `options()` and the signals from it).
    AgentSession *claudeLive(const QString &claudeId) const;
    // "Continuar aqui": a session open somewhere else is copied (a fork, with a new id)
    // into a new tab that can be written to, as a new local chat of the same project; the original
    // stays as it is. Returns the new tab's key.
    Q_INVOKABLE QString continueHere();
    // ---- Local chats (ticket 288, ADR 0032) ----
    // A chat with the `program` of this computer (`claude`, `opencode`: AgentPrograms), in `folder`, as a chat task of `project` (route
    // `local`), in a tab of its own (or the empty front one). Its session's id is made here
    // (`--session-id`), `name` is the session's name (`-n`, may be empty: the first message names the
    // chat then) and, with `useWorktree`, it runs in a new worktree made by Claude Code itself
    // (`-w <worktree>`, which runs the repository's WorktreeCreate hook; `worktree` may be empty,
    // Claude Code names it). The process starts at once, after the same `claude` check as a first
    // message. Its turns are reported to the API (`LocalChatReporter`) as they go: preparing while
    // the process or the worktree hook starts, running, waiting for a permission, a question or a plan,
    // and how it ended. Returns the tab's key, "" when there is no client. A program that needs no folder (a model of this computer,
    // ADR 0091) takes none: `folder` is empty and `model` is the model of its catalog the person picked.
    QString openNewLocalChat(const Project &project, const QString &folder, const QString &program, const QString &name, bool useWorktree,
                             const QString &worktree, const QString &model = {});
    // Where the turns of the local chats are told to the API (main.cpp and the test Harness set it; without
    // one nothing is reported).
    void setLocalReporter(LocalChatReporter *reporter);
    // Which folder of this computer a project is linked to: a local chat reopened from the list resumes
    // its Claude Code session there. Without it every local chat opens read only.
    void setFolderLinks(FolderLinks *links) { m_folderLinks = links; }
    // Starts the process of the front new session again (after the worktree could not be made).
    Q_INVOKABLE void retryClaudeStart();
    // The failed turn's message again.
    Q_INVOKABLE void retryClaude();
    // Withdraws a queued message of the front session.
    Q_INVOKABLE void removeQueuedMessage(const QString &uuid);
    // Esc: stops the running turn of the front Claude tab (closes a pending confirmation first).
    Q_INVOKABLE void interruptActive();
    // Ctrl+Q and the window's close: quits (quitApproved) at once, or asks first when a
    // turn is running.
    Q_INVOKABLE void requestQuit();
    Q_INVOKABLE void confirmClose();
    Q_INVOKABLE void dismissClose();

    // ---- Permissions, questions and the mode of a Claude Code Session (ticket 274) ----
    // `activeClaude.pending` lists the cards waiting for an answer and each turn carries its
    // `cards` (see ClaudeAsks); `activeClaude.permissionMode` is the mode of the session
    // ("default", "acceptEdits" or "plan"; whatever else the CLI reports is shown as it is).
    // "once", "always" or "deny" for a permission or plan card (a plan approves with "once").
    Q_INVOKABLE void answerClaudeAsk(const QString &requestId, const QString &choice);
    // Picks an option of a question card; submits when the card is one single choice question.
    Q_INVOKABLE void chooseClaudeOption(const QString &requestId, int question, const QString &label);
    // The user's own words as the answer of a question ("Other"); blank text takes them back.
    Q_INVOKABLE void setClaudeOther(const QString &requestId, int question, const QString &text);
    Q_INVOKABLE void submitClaudeQuestion(const QString &requestId);
    // The mode of the session in front (default, acceptEdits, plan): before the first message it is
    // what the process starts with, after it the live process is told. Any other mode is refused.
    Q_INVOKABLE void setClaudePermissionMode(const QString &mode);
    // How a turn that ends, or a request for an answer, reaches the user while the window is
    // inactive: (title, body). main.cpp sends a desktop notification, tests record the calls.
    using Notifier = std::function<void(const QString &title, const QString &body)>;
    void setNotifier(Notifier notifier) { m_notifier = std::move(notifier); }
    // ---- Commands, model and effort of a Claude Code Session (ticket 275) ----
    // Starts the session's `claude` without a message when the tab has none yet, so it
    // announces its commands and models (once the setup check passed). Typing `/` and
    // opening the model chip do it.
    Q_INVOKABLE void prepareClaude();
    // Moves the highlight of the `/` list (wraps).
    Q_INVOKABLE void slashMove(int delta);
    // Enter / Tab on the highlighted command; true when there was one.
    Q_INVOKABLE bool slashAccept(bool completeOnly = false);
    // Puts that command in the message box: sent at once when it takes no argument (like
    // the terminal), else `/name ` waits for the argument. `/model` opens the model list.
    Q_INVOKABLE void chooseClaudeCommand(const QString &name, bool completeOnly = false);
    // The model / effort of the session (a value of `claudeModelInfo`): asked of the live
    // process, which is restarted resuming the same session when it does not take it.
    Q_INVOKABLE void chooseClaudeModel(const QString &value);
    Q_INVOKABLE void chooseClaudeEffort(const QString &level);

    // ---- Turns ----
    Q_INVOKABLE void toggleTrace(const QString &turnId);
    // Opens or closes one entry of a turn's trace (its result, diff or report).
    Q_INVOKABLE void toggleEntry(const QString &turnId, const QString &entryId);

    // ---- Composer ----
    Q_INVOKABLE void addChip(const QString &id, const QString &name);
    Q_INVOKABLE void removeChip(const QString &id);
    Q_INVOKABLE void loadAttachChoices();
    // Sends the draft (with the chips) as a new turn, or does what it says: the commands of the web (`/model`, `/modelo`, `/claude`,
    // `/app`...) and the link of a video, which goes to the transcription.
    Q_INVOKABLE void send();
    // "Send anyway": the message the server refused for its sensitive data, after the person read why.
    Q_INVOKABLE void sendAnyway();
    // Ticket 276. Pictures for the message of a writable Claude Code Session tab: files (local
    // urls or paths, from a drop), the clipboard (Ctrl+V; false when it holds text, so the text
    // pastes), or bytes. Each returns whether at least one picture was attached.
    Q_INVOKABLE bool attachImageFiles(const QVariantList &urls);
    Q_INVOKABLE bool pasteImage();
    // `bytes` is a whole picture file (png, jpeg, gif or webp), like a dropped image of a page.
    Q_INVOKABLE bool attachImageBytes(const QByteArray &bytes, const QString &name);
    Q_INVOKABLE void removeImage(const QString &id);
    QVariantList images() const;
    QString imageError() const { return m_imageError; }
    // What the clipboard holds (the real one, or a test's).
    struct ClipboardContent {
        QImage image;
        QList<QUrl> urls;
        bool hasText = false;
    };
    void setClipboardReader(std::function<ClipboardContent()> reader) { m_clipboard = std::move(reader); }
    // Stops the running turn of the front conversation.
    Q_INVOKABLE void cancel();

signals:
    void tabsChanged();
    void activeChanged();
    void draftChanged();
    void composerChanged();
    void attachChoicesChanged();
    void claudeChanged();
    void closeConfirmChanged();
    // `/model` asks for the model list (the composer opens it).
    void claudeModelPickerRequested();
    // A new chat is in front, maybe in the tab that was already there: the composer takes the keyboard.
    void newChatOpened();
    // The app may quit: nothing runs, or the user confirmed.
    void quitApproved();

private:
    struct ImageAttachment {
        QString id;
        QString name;
        PreparedImage image;
    };
    struct Chip {
        QString id;
        QString name;
    };
    struct Tab {
        QString key;
        QString id; // the conversation; empty until the first send returns
        QString title;
        RequestDto request;
        bool loaded = false;
        bool fetching = false;
        bool gaveUp = false; // polling stopped after repeated failures
        int failures = 0;
        QString draft;
        QList<Chip> chips;
        QList<ImageAttachment> images;
        ChatRules::Mode mode = ChatRules::Mode::Follow;
        QString folder; // ticket 286: the linked folder a new chat was started with
        QSet<QString> openTraces;
        bool sending = false;
        QString sendError;
        QString sendErrorText;
        QString notice;
        // The conversation was written to through the API, as the turns of a computer (`/api/ai/machines/{id}/turns`): the app of that
        // computer runs them, so this tab never takes up the session on disk (two processes must not write one history).
        bool viaMachine = false;
        // A failed send keeps its message id, so retrying the same text is the
        // same message (the server dedupes by id).
        QString pendingId;
        QString pendingPayload;
        // Ticket 271: a tab is a chat task ("task") or a Claude Code Session
        // ("claude"; `id` stays empty, so nothing asks the API about it).
        QString kind = "task";
        bool isClaude() const { return kind == "claude"; }
        QString claudeId;
        // Spec #501: the program that answers this tab (a row of AgentPrograms), and whether it still has to say the id of
        // the session it made (nothing is reported to the API before it does).
        QString program = "claude";
        bool sessionPending = false;
        QString setupDetail; // the version of a program the app was not proven on
        QString localModel; // a program with no folder (a model of this computer): the model the person picked, until the session knows it
        QString claudeCwd;
        QPointer<ClaudeConversation> conversation;
        QPointer<ClaudeTranscriptFollower> follower;
        // "<turn id>\n<entry id>" of the trace entries opened.
        QSet<QString> openEntries;
        // Ticket 272
        QPointer<AgentSession> live;
        qint64 ownedPid = 0; // the last pid of this tab's own process (it is not "elsewhere")
        QString forkFrom;    // the session a fork was made from, until the copy exists
        QString setupProblem; // "", "missing" or "notLoggedIn": what the last check found
        // Ticket 274: chosen before the process exists ("" leaves the user's own default).
        QString permissionMode;
        // Ticket 277: a session made here that Claude Code has not saved yet.
        bool fresh = false;
        QString startName;
        bool startWorktree = false;
        QString startWorktreeName;
        // Ticket 275
        QString slashDismissed; // the draft Esc closed the `/` list for
        int slashIndex = 0;
        bool preparing = false; // a setup check for prepareClaude() is running
        bool prepareTried = false; // asked for this `/`; asked again after the draft leaves it
        // Ticket 288: a local chat, the Claude Code of this computer as a chat task of `request.project`
        // (kind "claude" inside: that is the engine that answers it; the tab is a chat task's).
        bool local = false;
        QString taskId;            // the chat task of the API ("" until the first report was accepted)
        bool localStarted = false; // the first message was sent (its card is in the execution drawer)
        QSet<QString> localSent;   // the turns made from here (what was sent): only these are told to the API
        QHash<QString, QString> localStatus;    // the status each was told with
        QHash<QString, QString> localText;      // the message each was told with (queued ones join a turn)
        QHash<QString, QString> localStartedAt; // when each began, kept the same in every report
    };

    Tab *tab(const QString &key);
    Tab *front();
    const Tab *front() const;
    int indexOfConversation(const QString &id) const;
    Tab &addTab(const QString &id, const QString &title);
    bool pristine(const Tab &tab) const;
    void activateIndex(int index);
    void changed(bool tabsToo = true);
    void refreshActive();
    void syncWorkspace();
    QString titleOf(const Tab &tab) const;
    QVariantMap turnVariant(const Tab &tab, const Turn &turn) const;
    QString effectiveRoute(const Tab &tab) const;
    QString encodedText(const Tab &tab) const;
    // A message on its way: what left the composer, and goes back to it when the message does not get there.
    struct Outgoing {
        QString key; // the tab's
        QString text;
        QString draft;
        QList<Chip> chips;
        bool allowSensitive = false;
    };
    void dispatch(bool allowSensitive);
    Outgoing begin(Tab &tab, bool allowSensitive);
    void fail(const Outgoing &out, const QString &error, const QString &text = {});
    void failWith(const Outgoing &out, const ApiError &error, const QString &route);
    void done(const QString &key, const QString &notice);
    void enterModelMode(const Outgoing &out, const QString &provider);
    void sendToServer(const Outgoing &out);
    void sendToComputer(const Outgoing &out);
    void sendVideo(const Outgoing &out, const QString &link);
    QString messageIdFor(Tab &tab, const QString &signature);
    void leaveConversation(Tab &tab);
    void accepted(const Outgoing &out, const RequestDto &answer, const RequestDto &fresh, const QString &messageId);
    void fetch(const QString &key);
    void applyRequest(const QString &key, const RequestDto &request);
    void poll();
    void updatePolling();
    void applyPollInterval();
    void markGone(const QString &key);
    void startClaudeTab(Tab &tab, const QVariantMap &row, const QString &program = QStringLiteral("claude"));
    void releaseClaudeTab(Tab &tab);
    void claudeStoreChanged();
    void nameLocalTabs(const QVariantMap &names);
    QVariantMap claudeInfo(const Tab &tab) const;
    QString setupOf(const QString &program) const { return m_setups.value(program, QStringLiteral("unknown")); }
    // Records what a check found for the tab's program and the tab's own problem; true when the program is ready.
    bool noteSetup(Tab &tab, const AgentSetup &setup);
    void refreshClaudeInfo();
    bool openElsewhere(const Tab &tab) const;
    bool claudeWritable(const Tab &tab) const;
    bool addImage(const PreparedImage &image, const QString &name);
    void sendClaude(Tab &tab);
    void beginNewClaude(const QString &key);
    void startFreshProcess(const QString &key);
    void performClaudeSend(const QString &key, const QString &text);
    // `draft` is the composer's text exactly as it was when the send began.
    void performClaudeSend(const QString &key, const QString &text, const QList<ImageAttachment> &images, const QString &draft);
    AgentSession *ensureLive(Tab &tab);
    void notifyClaude(const QString &key, const QString &body);
    bool interceptClaudeCommand(Tab &tab, const QString &text);
    void removeTab(const QString &key);
    // Ticket 288
    void reportLocal(const QString &key);
    LocalTurnReport localSnapshot(Tab &tab, const Turn &turn, const QString &status);
    void noteLocalSend(const QString &key, const QString &turnId, const QString &text, bool idle);
    void tellLocal(Tab &tab, const Turn &turn, const QString &status);
    void adoptLocal(const QString &key);
    void afterRequestRead(const QString &key);

    ApiClient *m_api;
    LocalChatReporter *m_reporter = nullptr;
    FolderLinks *m_folderLinks = nullptr;
    Session *m_session;
    Workspace *m_workspace;
    QList<Tab> m_tabs;
    int m_active = 0;
    int m_counter = 0;
    QVariantList m_tabsVariant;
    QVariantMap m_activeRequest;
    QVariantMap m_activeClaude;
    ClaudeStore *m_store = nullptr;
    QHash<QString, AgentClient *> m_clients; // by program
    AgentClient *m_claudeClient = nullptr;   // the one `setClaudeCode` made
    QVariantMap m_closeConfirm;
    Notifier m_notifier;
    QString m_closeKey;
    // What the last check of each program found: unknown | ready (checked, until a start fails) | missing | notLoggedIn | unsupported | outdated
    QHash<QString, QString> m_setups;
    bool m_activeLoading = false;
    QVariantList m_activeTurns;
    TurnModel m_turnsModel;
    QTimer m_poll;
    int m_activePollMs = 1000;
    int m_inactivePollMs = 5000;
    ModelPicker *m_picker;
    QVariantList m_attachChoices;
    bool m_attachLoading = false;
    QString m_imageError;
    std::function<ClipboardContent()> m_clipboard;
};

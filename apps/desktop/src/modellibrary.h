#pragma once

#include <QHash>
#include <QList>
#include <QObject>
#include <QPointer>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>
#include <functional>

#include "agentsession.h"
#include "filedownload.h"
#include "llamainstall.h"
#include "localmodels.h"
#include "modelfit.h"

class LlamaHost;

// The models of this computer, as one object (spec #524, ticket #531, ADR 0091): for each model of the catalog its size, whether it
// fits this computer, and where it is (not downloaded, partly, queued, downloading, being checked, ready, or failed), and the actions
// that change it. The models screen of the window reads and drives it, and ticket #532 (the web asking this computer to download a
// model) is its second user: THE one place that downloads, checks and deletes models.
//
// What a caller of #532 uses, and nothing else:
//
//  - `models()` / `modelOf(id)`: `[{id, name, company, companyId, bytes, fits, state, downloadedBytes, verifiedBytes, error, notice,
//    needed, available, waitsProgram, inUse}]`. `waitsProgram`: it waits for the person's ok to set the program up (or for that set-up). `fits` is `good` ("roda bem"), `slow` ("fica lento") or `no` ("não cabe"), judged by `ModelFit` from
//    the memory of the moment. `state` is `notDownloaded`, `partial` (a piece is on the disk, nothing running), `queued`, `downloading`,
//    `verifying`, `ready` or `failed` (`error` says why: the kinds of `FileDownload`, `insecure` `space` `diskFull` `network` `http`
//    `size` `hash` `file`). `notice` is the last answer that refused a request for this model (`doesNotFit` or `noSpace`, with the bytes
//    that were needed and the ones free), until the next action on it.
//  - `changed()`: anything of the above moved (progress too, at most about six times a second).
//  - `download(id)` -> `Answer`: `Accepted` (it runs now or waits for the one before it; asking again for one that is already
//    running or queued is `Accepted` too), `AlreadyReady`, `DoesNotFit`, `NoSpace` (told BEFORE anything is written), `NeedsProgram`
//    (this computer has no `llama-server` that serves the models and the app's is not set up: nothing was started, the screen asks
//    the person's ok, and the model is remembered for after it), `Unknown`.
//  - `stop(id)`: stops a running download or takes a queued one out of the line; a stopped download leaves nothing on the disk.
//
// Careful with `Accepted`: until the first look at the program ends (a moment after start, or after the screen opens) the library does
// not know whether this computer has one that serves, so it accepts, and if there turns out to be none the request becomes "waits for
// the person's ok" (`program().asking`, the model's state `queued`). A caller watches `changed()` and `program()` for that, and does not
// take `Accepted` as "it will download".
//
// `remove(id)` -> `Removal`: `Removed`, `InUse` (a turn is answering with it: nothing was touched), `Unknown`, `Failed`. A model that is not
// in the catalog also leaves the list when its files are gone.
// `stop(id)` -> true when it was running or waiting.
//
// A request that comes from another machine NEVER sets the program up by itself: `download` only ever answers `NeedsProgram`; what
// sets it up is `installProgram()`, which only the window's button calls, after the person said ok.
//
// One download runs at a time; the others wait in the order they were asked for (the disk and the line are shared, and a model of 12 GB
// does not need two readers of the same link).
class ModelLibrary : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantList models READ models NOTIFY changed)
    // The program that runs the models: `{state, source, build, asking, wanted, packageBytes, doneBytes, error}`; `state` is `unknown`
    // (not looked at yet), `ready`, `missing`, `old` (one is installed but is too old), `downloading`, `checking`, `unpacking` or
    // `failed`. `asking` is true when a model waits for the person's ok to set it up, and `wanted` is that model's name.
    Q_PROPERTY(QVariantMap program READ program NOTIFY changed)
    Q_PROPERTY(bool anyReady READ anyReady NOTIFY changed)

public:
    enum class Answer { Accepted, AlreadyReady, DoesNotFit, NoSpace, NeedsProgram, Unknown };
    Q_ENUM(Answer)
    enum class Removal { Removed, InUse, Unknown, Failed };
    Q_ENUM(Removal)

    struct Options {
        DownloadPolicy policy;                // of the models
        LlamaInstall::Options install;        // of the program (its own policy)
        std::function<Memory()> memory;       // the memory of this computer; `ModelFit::measure` when empty
        bool checkProgram = true;             // look at the program right away (a test turns it off to decide the order)
    };

    ModelLibrary(LlamaHost *host, const Options &options, QObject *parent = nullptr);
    explicit ModelLibrary(LlamaHost *host, QObject *parent = nullptr) : ModelLibrary(host, Options(), parent) {}
    ~ModelLibrary() override;

    QVariantList models() const;
    Q_INVOKABLE QVariantMap modelOf(const QString &id) const;
    QVariantMap program() const;
    bool anyReady() const;

    // See the top. The answer of the QML side is `answerId(...)`, a word.
    Answer download(const QString &id);
    // The same for a model that may not be in the catalog (ADR 0100): what a request from the web says of it, which is checked first
    // (`LocalModels::fromSpec`; a spec that is not valid is `Unknown`, and nothing is written). A model of the catalog is always the
    // catalog's, whatever `spec` says. Another one is remembered on the disk (`LocalModels::remember`) and listed from then on, whether
    // the download starts or not (`DoesNotFit`, `NoSpace`, `NeedsProgram` say why); a model that is ready, running or waiting is left as
    // it is, and one that is idle and now has another file (another sha256) loses the old piece first.
    Answer download(const QString &id, const MachineModelSpec &spec);
    Q_INVOKABLE QString askDownload(const QString &id) { return answerId(download(id)); }
    Q_INVOKABLE bool stop(const QString &id);
    // Deletes the file, its mark and any piece of it, after the window asked the person. A model a turn is using is never deleted
    // (`InUse`); one that is only loaded in memory is unloaded first.
    Removal remove(const QString &id);
    Q_INVOKABLE QString askRemove(const QString &id) { return removalId(remove(id)); }

    // The person said ok to the app setting up the official llama.cpp: downloads, checks and unpacks it, then starts the models that
    // waited for it. Only the window calls it.
    Q_INVOKABLE void installProgram();
    // Stops that set-up; what it had downloaded is thrown away.
    Q_INVOKABLE void stopProgram();
    // The person said no: the models that waited are forgotten.
    Q_INVOKABLE void declineProgram();
    // Look at the disk, the program and the memory again (the screen was opened).
    Q_INVOKABLE void refresh();

    static QString answerId(Answer answer);
    static QString removalId(Removal removal);

    LlamaInstall *install() const { return m_install; }
    Memory memory() const { return m_memory; }

signals:
    void changed();
    // The models that are ready are not the same any more (one finished, one was deleted): the dialogs that offer them look again.
    void readyChanged();

private:
    enum class Program { Unknown, Ready, Missing, Old };

    const LocalModel *modelFor(const QString &id) const;
    QString stateOf(const LocalModel &model) const;
    qint64 spaceFor(const LocalModel &model, qint64 *available) const;
    void checkProgram();
    void programChecked(const AgentSetup &setup, quint64 generation);
    void refreshMemory();
    void pump();
    void begin(const LocalModel &model);
    void downloadFinished();
    void installFinished();
    void settle();
    void touched();

    LlamaHost *m_host;
    Options m_options;
    LlamaInstall *m_install = nullptr;
    FileDownload *m_current = nullptr;
    QString m_currentId;
    QStringList m_queue;
    QStringList m_wanted; // waiting for the person's ok to set the program up
    QHash<QString, DownloadResult> m_failed;
    struct Notice {
        QString kind;
        qint64 needed = 0;
        qint64 available = 0;
    };
    QHash<QString, Notice> m_notices;
    Memory m_memory;
    Program m_program = Program::Unknown;
    int m_programBuild = 0;
    QString m_programVersion;
    bool m_installFailed = false;
    bool m_justInstalled = false; // the set-up ended well and the program is being looked at again
    DownloadResult m_installResult;
    QStringList m_ready;
    quint64 m_generation = 0;
};

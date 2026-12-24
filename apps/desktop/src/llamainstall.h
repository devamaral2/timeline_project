#pragma once

#include <QList>
#include <QObject>
#include <QPointer>
#include <QString>
#include <QUrl>
#include <atomic>
#include <functional>
#include <memory>

#include "filedownload.h"

// The official `llama-server` package the app can set up when the computer has none that serves (spec #524, ticket #531, ADR 0091).
// Only with the person's ok (the caller asks first); never from a request that came from afar.
//
// ONE pinned release of llama.cpp, read on 2026-12-24 from the release page of github.com/ggml-org/llama.cpp (`b13368`: the tag the
// proofs of ticket #530 ran against; the `digest` of each asset in the releases API). Each asset has its size and sha256 written below:
// the package is downloaded, checked against them and only then opened. A new release is a new row, read again from that page.
//
// Which package: Linux on x86_64 only (the arm64 packages exist but were not run, so they are not offered). The Vulkan one when a
// graphics card of AMD or NVIDIA is there and the Vulkan loader (`libvulkan.so.1`) is on the system, else the CPU one: the Vulkan
// package carries the processor backends too, but without the loader it has nothing to draw on, and the CPU package is smaller.
struct LlamaPackage {
    QString tag;     // "b13368"
    int build = 0;   // 13368
    QString variant; // "cpu" or "vulkan"
    QString file;    // the asset's name
    qint64 bytes = 0;
    QString sha256;

    // The folder the package opens into ("llama-b13368"), and what is in it.
    QString top() const { return QStringLiteral("llama-") + tag; }
    QUrl url() const;
    // "b13368-cpu": the folder it is installed in.
    QString folderName() const { return tag + '-' + variant; }
};

namespace LlamaPackages {

QList<LlamaPackage> pinned();
// The one for a computer, or null (no official package it can use).
const LlamaPackage *choose(const QList<LlamaPackage> &packages, const QString &arch, bool gpu, bool vulkanLoader);
// A card of AMD (0x1002) or NVIDIA (0x10de) in /sys/class/drm: a card the Vulkan package can use. Intel is not counted.
bool gpuPresent(const QString &drmRoot = QStringLiteral("/sys/class/drm"));
// `libvulkan.so.1` in one of these folders.
bool vulkanLoaderPresent(const QStringList &folders = {});

} // namespace LlamaPackages

class LlamaInstall : public QObject {
    Q_OBJECT

public:
    struct Options {
        // `$XDG_DATA_HOME/candeia/llama` when empty.
        QString folder;
        // The pinned ones when empty.
        QList<LlamaPackage> packages;
        DownloadPolicy policy;
        // The computer, decided by the tests; unset: looked at when the install starts.
        QString arch;
        int gpu = -1;    // -1: look
        int vulkan = -1; // -1: look
        // Replaces where the package is downloaded from, for the tests (with `policy.allowLoopbackHttp`).
        std::function<QUrl(const LlamaPackage &)> urlOf;
    };
    enum class State { Idle, Downloading, Checking, Unpacking, Ready, Failed };

    explicit LlamaInstall(QObject *parent = nullptr) : LlamaInstall(Options(), parent) {}
    explicit LlamaInstall(const Options &options, QObject *parent = nullptr);
    ~LlamaInstall() override;

    State state() const { return m_state; }
    bool active() const { return m_state == State::Downloading || m_state == State::Checking || m_state == State::Unpacking; }
    // What would be (or is being) installed here; null when the computer has no official package.
    const LlamaPackage *package() const;
    // This version of the app's package is on disk and whole.
    bool installed() const;
    QString executable() const;
    // The bytes of the package, and what is done of the download (or of the check, in the second phase).
    qint64 totalBytes() const;
    qint64 doneBytes() const;
    DownloadResult result() const { return m_result; }
    QString folder() const { return m_folder; }

    // Downloads, checks, opens in a new private folder and makes it ready by one rename. Everything else installed here is removed.
    void install();
    // The person gave up: what was downloaded is removed.
    void stop();
    // Removes what an install that did not end left, and the packages of another version of the app.
    void sweepStale();

    // The `llama-server` of the app's package with the default folder and the pinned packages ("" when none is installed).
    static QString appExecutable();
    static QString defaultFolder();

signals:
    void changed();
    void finished();

private:
    void downloaded();
    void unpacked(bool ok, const QString &error, quint64 generation, const QString &staging);
    void fail(const QString &kind, const QString &detail, qint64 needed = 0, qint64 available = 0);

    Options m_options;
    QString m_folder;
    State m_state = State::Idle;
    DownloadResult m_result;
    QPointer<FileDownload> m_download;
    std::shared_ptr<std::atomic<bool>> m_workerDone;
    QString m_staging;
    quint64 m_generation = 0;
    LlamaPackage m_chosen;
    bool m_hasChosen = false;
};

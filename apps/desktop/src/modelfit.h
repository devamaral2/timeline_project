#pragma once

#include <QString>

#include "localmodels.h"

// Does a model fit this computer (spec #524, ticket #531, ADR 0091): "runs well", "runs slowly" or "does not fit". A PURE rule over what
// was measured, so it is tested with made-up memory; measuring is `ModelFit::measure` (reads /proc/meminfo and /sys/class/drm, runs
// nothing) and `ModelFit::parseDevices` (the output of `llama-server --list-devices`, read from the program the app itself runs).
//
// What a model needs is what the file holds in memory plus the cache of the conversation (the context) plus a working buffer:
//   need = file + context * 128 KiB + 512 MiB
// The 128 KiB per token is the f16 cache of a model of 8 billion parameters with grouped attention (32 layers x 8 heads of 128 x 2
// bytes x 2): a RULE OF THUMB for the catalog's 4 to 20 billion parameter models, not a measure of each (the catalog does not carry
// the layers of each model). The buffer is what the compute graph and the runtime take beyond that.
//
// Then, in this order:
//   1. a card is known (video memory) and `need` plus 256 MiB for the desktop and the driver fits what is free on it: RUNS WELL (all on
//      the card);
//   2. `need` plus 1 GiB left for the computer fits the memory the computer has available: with a card that is too small the model
//      spills over to the processor; with no card it is the processor's: RUNS WELL only when the file is up to 3 GiB (a model that
//      size reads about 10 words a second on an ordinary processor), else RUNS SLOWLY;
//   3. otherwise DOES NOT FIT.
// "Free" and "available" are what the machine has NOW (a browser open takes from it), so the answer is read again whenever the list
// is shown. Neither memory known (no /proc/meminfo): RUNS SLOWLY, never "does not fit" on a guess; loading it still says if it ran out.
struct Memory {
    // In bytes; -1 when not known.
    qint64 ramTotal = -1;
    qint64 ramAvailable = -1;
    qint64 gpuTotal = -1;
    qint64 gpuFree = -1;
    // The name of the card the numbers are of ("" when only the amount is known).
    QString gpuName;

    bool hasGpu() const { return gpuTotal > 0; }
};

enum class Fit { Good, Slow, No };

namespace ModelFit {

constexpr qint64 kContextBytesPerToken = 128 * 1024;
constexpr qint64 kComputeBuffer = 512LL * 1024 * 1024;
constexpr qint64 kGpuHeadroom = 256LL * 1024 * 1024;
constexpr qint64 kRamHeadroom = 1024LL * 1024 * 1024;
constexpr qint64 kCpuGoodBytes = 3LL * 1024 * 1024 * 1024;

// What the model takes in memory with the context the app opens it with.
qint64 needed(const LocalModel &model);
Fit judge(const LocalModel &model, const Memory &memory);
// "good", "slow", "no": what the report and the screen's code name them.
QString idOf(Fit fit);

// What this computer has now. `procMeminfo` and `drmRoot` are where it reads, so a test points them at made-up files.
Memory measure(const QString &procMeminfo = QStringLiteral("/proc/meminfo"), const QString &drmRoot = QStringLiteral("/sys/class/drm"));
// `MemTotal` and `MemAvailable` of /proc/meminfo, in bytes.
void parseMeminfo(const QString &text, qint64 *total, qint64 *available);
// The largest card of `llama-server --list-devices` ("  Vulkan0: AMD Radeon RX 6600 (RADV NAVI23) (8192 MiB, 7252 MiB free)"); the
// processor is not a card. Nothing found: the memory is returned as it came.
Memory parseDevices(const QString &text, const Memory &base);

} // namespace ModelFit

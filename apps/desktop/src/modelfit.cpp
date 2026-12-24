#include "modelfit.h"

#include <QDir>
#include <QFile>
#include <QRegularExpression>

qint64 ModelFit::needed(const LocalModel &model) {
    const qint64 context = model.contextTokens > 0 ? model.contextTokens : LocalModels::kDefaultContext;
    return model.bytes + context * kContextBytesPerToken + kComputeBuffer;
}

Fit ModelFit::judge(const LocalModel &model, const Memory &memory) {
    const qint64 need = needed(model);
    if (memory.hasGpu()) {
        const qint64 free = memory.gpuFree >= 0 ? qMin(memory.gpuFree, memory.gpuTotal) : memory.gpuTotal;
        if (need + kGpuHeadroom <= free)
            return Fit::Good;
    }
    const qint64 ram = memory.ramAvailable >= 0 ? memory.ramAvailable : memory.ramTotal;
    if (ram < 0)
        return Fit::Slow; // nothing to compare with: not a "does not fit" on a guess
    if (need + kRamHeadroom > ram)
        return Fit::No;
    // Here the processor does the work (all of it, or what the card could not hold).
    return !memory.hasGpu() && model.bytes <= kCpuGoodBytes ? Fit::Good : Fit::Slow;
}

QString ModelFit::idOf(Fit fit) {
    switch (fit) {
    case Fit::Good:
        return QStringLiteral("good");
    case Fit::Slow:
        return QStringLiteral("slow");
    case Fit::No:
        break;
    }
    return QStringLiteral("no");
}

void ModelFit::parseMeminfo(const QString &text, qint64 *total, qint64 *available) {
    static const QRegularExpression line(QStringLiteral("^(MemTotal|MemAvailable):\\s+(\\d+)\\s*kB\\s*$"),
                                         QRegularExpression::MultilineOption);
    *total = -1;
    *available = -1;
    auto it = line.globalMatch(text);
    while (it.hasNext()) {
        const auto match = it.next();
        const qint64 bytes = match.captured(2).toLongLong() * 1024;
        (match.captured(1) == QLatin1String("MemTotal") ? *total : *available) = bytes;
    }
}

namespace {

qint64 readNumber(const QString &path) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return -1;
    bool ok = false;
    const qint64 value = file.read(64).trimmed().toLongLong(&ok);
    return ok && value >= 0 ? value : -1;
}

} // namespace

Memory ModelFit::measure(const QString &procMeminfo, const QString &drmRoot) {
    Memory memory;
    QFile meminfo(procMeminfo);
    if (meminfo.open(QIODevice::ReadOnly))
        parseMeminfo(QString::fromUtf8(meminfo.read(64 * 1024)), &memory.ramTotal, &memory.ramAvailable);
    // The video memory the amdgpu driver says in sysfs, one `cardN/device` each (the entries with a dash are connectors). A card with
    // no such file (Intel, NVIDIA's own driver) is not measured here; `--list-devices` of the program can still tell.
    const QDir drm(drmRoot);
    static const QRegularExpression card(QStringLiteral("^card\\d+$"));
    for (const QString &name : drm.entryList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name)) {
        if (!card.match(name).hasMatch())
            continue;
        const QString device = drm.filePath(name) + QStringLiteral("/device/");
        const qint64 total = readNumber(device + QStringLiteral("mem_info_vram_total"));
        if (total <= 0 || total <= memory.gpuTotal)
            continue;
        const qint64 used = readNumber(device + QStringLiteral("mem_info_vram_used"));
        memory.gpuTotal = total;
        memory.gpuFree = used >= 0 && used <= total ? total - used : -1;
        memory.gpuName.clear();
    }
    return memory;
}

Memory ModelFit::parseDevices(const QString &text, const Memory &base) {
    static const QRegularExpression device(QStringLiteral("^\\s*([A-Za-z0-9_]+):\\s*(.*?)\\s*\\((\\d+) MiB, (\\d+) MiB free\\)\\s*$"));
    Memory memory = base;
    qint64 best = 0;
    for (const QString &line : text.split('\n')) {
        const auto match = device.match(line);
        if (!match.hasMatch() || match.captured(1).startsWith(QLatin1String("CPU"), Qt::CaseInsensitive))
            continue;
        const qint64 total = match.captured(3).toLongLong() * 1024 * 1024;
        if (total <= best)
            continue;
        best = total;
        memory.gpuTotal = total;
        memory.gpuFree = qMin(total, match.captured(4).toLongLong() * 1024 * 1024);
        memory.gpuName = match.captured(2);
    }
    return memory;
}

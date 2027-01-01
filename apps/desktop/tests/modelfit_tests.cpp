#include <QDir>
#include <QFile>
#include <QTemporaryDir>
#include <QtTest>

#include "modelfit.h"

namespace {

constexpr qint64 kMiB = 1024LL * 1024;
constexpr qint64 kGiB = 1024 * kMiB;

LocalModel modelOf(qint64 bytes, int context = 32768) {
    LocalModel model;
    model.id = "t";
    model.name = "T";
    model.bytes = bytes;
    model.contextTokens = context;
    return model;
}

Memory memory(qint64 ramAvailable, qint64 gpuTotal = -1, qint64 gpuFree = -1) {
    Memory out;
    out.ramTotal = ramAvailable + 4 * kGiB;
    out.ramAvailable = ramAvailable;
    out.gpuTotal = gpuTotal;
    out.gpuFree = gpuFree;
    return out;
}

bool write(const QString &path, const QByteArray &contents) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

} // namespace

// "Does it fit": the pure rule over made-up memory, then the reading of what the computer says (ticket #531, ADR 0091).
class ModelFitTests : public QObject {
    Q_OBJECT

private slots:
    void aModelNeedsItsFileTheCacheOfItsContextAndABuffer() {
        const LocalModel model = modelOf(4 * kGiB, 32768);
        // What the server and the web count too (`MODEL_MEMORY_OVERHEAD_BYTES` of the contract).
        QCOMPARE(ModelFit::needed(model), 4 * kGiB + 32768LL * 128 * 1024 + 512 * kMiB);
        QCOMPARE(ModelFit::needed(model), 4 * kGiB + 4 * kGiB + 512 * kMiB);
        // The context the catalog says; the app's default when it says none.
        QCOMPARE(ModelFit::needed(modelOf(1 * kGiB, 0)), ModelFit::needed(modelOf(1 * kGiB, LocalModels::kDefaultContext)));
        // A bigger context asks for more.
        QVERIFY(ModelFit::needed(modelOf(4 * kGiB, 65536)) > ModelFit::needed(model));
    }

    void withACardThatHoldsItItRunsWell() {
        const LocalModel model = modelOf(4 * kGiB);
        const qint64 need = ModelFit::needed(model);
        QCOMPARE(ModelFit::judge(model, memory(32 * kGiB, 16 * kGiB, 16 * kGiB)), Fit::Good);
        // The edge: the card's free memory has to hold the need and 256 MiB for the desktop and the driver.
        QCOMPARE(ModelFit::judge(model, memory(32 * kGiB, 16 * kGiB, need + ModelFit::kGpuHeadroom)), Fit::Good);
        QCOMPARE(ModelFit::judge(model, memory(32 * kGiB, 16 * kGiB, need + ModelFit::kGpuHeadroom - 1)), Fit::Slow);
    }

    void withACardTooSmallItSpillsToTheProcessorAndRunsSlowly() {
        const LocalModel model = modelOf(12 * kGiB);
        QCOMPARE(ModelFit::judge(model, memory(32 * kGiB, 8 * kGiB, 7 * kGiB)), Fit::Slow);
    }

    void theFreeMemoryOfTheCardCountsNotTheTotal() {
        const LocalModel model = modelOf(4 * kGiB);
        // 16 GiB card, but a game holds all but 1 GiB: it does not run well there.
        QCOMPARE(ModelFit::judge(model, memory(32 * kGiB, 16 * kGiB, 1 * kGiB)), Fit::Slow);
        // The free memory is never trusted above the total (a driver that reports nonsense).
        QCOMPARE(ModelFit::judge(model, memory(32 * kGiB, 2 * kGiB, 200 * kGiB)), Fit::Slow);
        // The total is the best that is known when the free memory is not.
        QCOMPARE(ModelFit::judge(model, memory(32 * kGiB, 16 * kGiB, -1)), Fit::Good);
    }

    void withNoCardOnlyTheComputersMemoryCounts() {
        // Small file: the processor reads it fast enough.
        QCOMPARE(ModelFit::judge(modelOf(2 * kGiB), memory(16 * kGiB)), Fit::Good);
        QCOMPARE(ModelFit::judge(modelOf(3 * kGiB), memory(16 * kGiB)), Fit::Good);
        // Bigger: it fits, and it is slow.
        QCOMPARE(ModelFit::judge(modelOf(3 * kGiB + 1), memory(16 * kGiB)), Fit::Slow);
        QCOMPARE(ModelFit::judge(modelOf(12 * kGiB), memory(32 * kGiB)), Fit::Slow);
    }

    void whatTheComputerDoesNotHaveDoesNotFit() {
        const LocalModel model = modelOf(12 * kGiB);
        const qint64 need = ModelFit::needed(model);
        QCOMPARE(ModelFit::judge(model, memory(8 * kGiB)), Fit::No);
        QCOMPARE(ModelFit::judge(model, memory(8 * kGiB, 4 * kGiB, 4 * kGiB)), Fit::No);
        // The edge: a gigabyte stays for the computer itself.
        QCOMPARE(ModelFit::judge(model, memory(need + ModelFit::kRamHeadroom)), Fit::Slow);
        QCOMPARE(ModelFit::judge(model, memory(need + ModelFit::kRamHeadroom - 1)), Fit::No);
    }

    void theAvailableMemoryCountsNotTheTotal() {
        Memory busy = memory(2 * kGiB);
        busy.ramTotal = 64 * kGiB; // a big machine, nearly all of it in use now
        QCOMPARE(ModelFit::judge(modelOf(2 * kGiB), busy), Fit::No);
    }

    void withNothingKnownItIsNeverAGuessOfDoesNotFit() {
        Memory unknown;
        QCOMPARE(ModelFit::judge(modelOf(12 * kGiB), unknown), Fit::Slow);
        // Only the total is known: it is what there is.
        Memory totalOnly;
        totalOnly.ramTotal = 16 * kGiB;
        QCOMPARE(ModelFit::judge(modelOf(2 * kGiB), totalOnly), Fit::Good);
        totalOnly.ramTotal = 4 * kGiB;
        QCOMPARE(ModelFit::judge(modelOf(12 * kGiB), totalOnly), Fit::No);
    }

    void theCatalogOnAMachineWithAnEightGigabyteCard() {
        // The numbers `llama-server --list-devices` and /proc/meminfo gave on a machine with an RX 6600 and 40 GB (the rule's example, not a
        // promise for any other machine): with the context of the server's agent even the 2.4 GiB model does not fit the card, so all of
        // them spill over to the processor and run slowly.
        Memory machine;
        machine.ramTotal = 40911920LL * 1024;
        machine.ramAvailable = 29199140LL * 1024;
        machine.gpuTotal = 8192 * kMiB;
        machine.gpuFree = 7252 * kMiB;
        QMap<QString, Fit> verdict;
        for (const LocalModel &model : LocalModels::all())
            verdict[model.id] = ModelFit::judge(model, machine);
        QCOMPARE(verdict["bonsai-2-9b"], Fit::Slow);
        QCOMPARE(verdict["gemma-4-e4b"], Fit::Slow);
        QCOMPARE(verdict["qwen3-5-9b"], Fit::Slow);
        QCOMPARE(verdict["gpt-oss-20b"], Fit::Slow);
        // On a 16 GiB computer with no card and 9 GiB free, the biggest does not fit and the Bonsai runs well.
        Memory small = memory(9 * kGiB);
        QCOMPARE(ModelFit::judge(*LocalModels::find("gpt-oss-20b"), small), Fit::No);
        QCOMPARE(ModelFit::judge(*LocalModels::find("bonsai-2-9b"), small), Fit::Good);
    }

    void theIdsTheReportAndTheScreenUse() {
        QCOMPARE(ModelFit::idOf(Fit::Good), QString("good"));
        QCOMPARE(ModelFit::idOf(Fit::Slow), QString("slow"));
        QCOMPARE(ModelFit::idOf(Fit::No), QString("no"));
    }

    // ---- What the computer says ----

    void meminfoGivesTheTotalAndWhatIsAvailable() {
        qint64 total = 0, available = 0;
        ModelFit::parseMeminfo("MemTotal:       40911920 kB\nMemFree:         1234 kB\nMemAvailable:   29199140 kB\nBuffers: 3 kB\n", &total,
                               &available);
        QCOMPARE(total, 40911920LL * 1024);
        QCOMPARE(available, 29199140LL * 1024);
        ModelFit::parseMeminfo("MemTotal: 100 kB\n", &total, &available);
        QCOMPARE(total, 100LL * 1024);
        QCOMPARE(available, -1LL);
        ModelFit::parseMeminfo("", &total, &available);
        QCOMPARE(total, -1LL);
    }

    void theVideoMemoryComesFromSysfsOfTheLargestCard() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        QVERIFY(write(dir.filePath("meminfo"), "MemTotal: 8388608 kB\nMemAvailable: 4194304 kB\n"));
        // A small card (an integrated one), a big one, a connector and a card with no such files (NVIDIA's own driver, Intel).
        QVERIFY(write(dir.filePath("drm/card0/device/mem_info_vram_total"), "536870912\n"));
        QVERIFY(write(dir.filePath("drm/card0/device/mem_info_vram_used"), "1000\n"));
        QVERIFY(write(dir.filePath("drm/card1/device/mem_info_vram_total"), "8573157376\n"));
        QVERIFY(write(dir.filePath("drm/card1/device/mem_info_vram_used"), "907448320\n"));
        QVERIFY(write(dir.filePath("drm/card1-DP-1/device/mem_info_vram_total"), "99999999999\n"));
        QVERIFY(write(dir.filePath("drm/card2/device/vendor"), "0x10de\n"));
        const Memory memory = ModelFit::measure(dir.filePath("meminfo"), dir.filePath("drm"));
        QCOMPARE(memory.ramTotal, 8LL * kGiB);
        QCOMPARE(memory.ramAvailable, 4LL * kGiB);
        QCOMPARE(memory.gpuTotal, 8573157376LL);
        QCOMPARE(memory.gpuFree, 8573157376LL - 907448320LL);
        QVERIFY(memory.hasGpu());
    }

    void noCardKnownIsNoCardNotAZero() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        QVERIFY(write(dir.filePath("meminfo"), "MemTotal: 8388608 kB\nMemAvailable: 4194304 kB\n"));
        QVERIFY(write(dir.filePath("drm/card0/device/vendor"), "0x8086\n"));
        QVERIFY(write(dir.filePath("drm/card0/device/mem_info_vram_total"), "0\n"));
        const Memory memory = ModelFit::measure(dir.filePath("meminfo"), dir.filePath("drm"));
        QVERIFY(!memory.hasGpu());
        QCOMPARE(memory.gpuTotal, -1LL);
        // Neither file nor folder: all unknown, no crash.
        const Memory nothing = ModelFit::measure(dir.filePath("none"), dir.filePath("nowhere"));
        QCOMPARE(nothing.ramTotal, -1LL);
        QVERIFY(!nothing.hasGpu());
    }

    void aGarbledFileIsNotANumber() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        QVERIFY(write(dir.filePath("drm/card0/device/mem_info_vram_total"), "lots\n"));
        QVERIFY(!ModelFit::measure(dir.filePath("none"), dir.filePath("drm")).hasGpu());
        QVERIFY(write(dir.filePath("drm/card0/device/mem_info_vram_total"), "-5\n"));
        QVERIFY(!ModelFit::measure(dir.filePath("none"), dir.filePath("drm")).hasGpu());
    }

    void theDeviceListOfTheProgramGivesTheCard() {
        // What `llama-server --list-devices` of b13368 (Vulkan build) printed.
        const QString text = "Available devices:\n  Vulkan0: AMD Radeon RX 6600 (RADV NAVI23) (8192 MiB, 7252 MiB free)\n";
        Memory base = memory(8 * kGiB);
        const Memory memory = ModelFit::parseDevices(text, base);
        QCOMPARE(memory.gpuTotal, 8192 * kMiB);
        QCOMPARE(memory.gpuFree, 7252 * kMiB);
        QCOMPARE(memory.gpuName, QString("AMD Radeon RX 6600 (RADV NAVI23)"));
        QCOMPARE(memory.ramAvailable, base.ramAvailable); // the rest is kept
    }

    void theProcessorIsNotACardAndNoDeviceLeavesTheMemoryAsItWas() {
        const Memory base = memory(8 * kGiB, 4 * kGiB, 3 * kGiB);
        const Memory none = ModelFit::parseDevices("Available devices:\n  (none)\n", base);
        QCOMPARE(none.gpuTotal, base.gpuTotal);
        QCOMPARE(none.gpuFree, base.gpuFree);
        const Memory cpuOnly = ModelFit::parseDevices("Available devices:\n  CPU: AMD Ryzen (65536 MiB, 60000 MiB free)\n", memory(8 * kGiB));
        QVERIFY(!cpuOnly.hasGpu());
        // Two cards: the larger one; a free value above the total is cut to it.
        const Memory two = ModelFit::parseDevices("  CUDA0: A (4096 MiB, 100 MiB free)\n  CUDA1: B (24576 MiB, 99999 MiB free)\n", memory(8 * kGiB));
        QCOMPARE(two.gpuName, QString("B"));
        QCOMPARE(two.gpuFree, 24576 * kMiB);
    }
};

QTEST_MAIN(ModelFitTests)
#include "modelfit_tests.moc"

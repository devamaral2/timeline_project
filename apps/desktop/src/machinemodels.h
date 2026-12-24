#pragma once

#include <QList>
#include <QObject>
#include <QTimer>
#include <QVariantMap>

#include "domain.h"

class ModelLibrary;

// The models of this computer in the words of the API (ticket #532, ADR 0090 "Os modelos do computador"): `ModelLibrary` read as the
// `models` of the machine report, and the requests the person made from afar turned into its actions. `MachineReporter` is the only
// user. Nothing here sets a program up, deletes a file or picks one: a request names a model of this app's own catalog and says
// download or stop, and a model whose program is missing answers `needs_program` until the person says ok in the window.
class MachineModels : public QObject {
    Q_OBJECT

public:
    explicit MachineModels(ModelLibrary *library, QObject *parent = nullptr);

    // Every model of the catalog, as it is now.
    QList<MachineModelReport> report() const;
    // Does what was asked, or refuses it: either way the next `report()` says how it went. An unknown model or action is nothing to do.
    void fulfil(const MachineModelRequest &request);

    // One row of `ModelLibrary::models()` in the words of the contract. `installing`: the program is being set up right now, so a model
    // that waits for it is on its way and not refused.
    static MachineModelReport reportOf(const QVariantMap &row, bool installing);

signals:
    // A model is in another state than the last one told (not the bytes of a download: those go with the heartbeat).
    void moved();

private:
    void look();
    QList<MachineModelReport> withoutProgress() const;

    ModelLibrary *m_library;
    QTimer m_look; // the library tells its progress several times a second: looked at once in a while
    QList<MachineModelReport> m_last;
};

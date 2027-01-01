#pragma once

#include <QList>
#include <QObject>
#include <QSet>
#include <QTimer>
#include <QVariantMap>

#include "domain.h"

class ModelLibrary;

// The models of this computer in the words of the API (ticket #532, ADR 0090 "Os modelos do computador", ADR 0100): `ModelLibrary` read
// as the `models` of the machine report, and the requests the person made from afar turned into its actions. `MachineReporter` is the
// only user. Nothing here sets a program up or picks a file: a request names a model, and says download, stop or delete. A model of the
// app's own catalog is the catalog's, always; any other one comes with the checked parts of where its file is (`MachineModelSpec`), is
// remembered by the library and is listed from then on. A model whose program is missing answers `needs_program` until the person
// says ok in the window, and a delete of a model a turn is answering with is refused: it says `in_use` until it is asked for again or
// goes.
class MachineModels : public QObject {
    Q_OBJECT

public:
    explicit MachineModels(ModelLibrary *library, QObject *parent = nullptr);

    // Every model of the library, as it is now: the catalog, then the others, at most `LocalModels::kMaxModels`.
    QList<MachineModelReport> report() const;
    // Does what was asked, or refuses it: either way the next `report()` says how it went. An unknown model or action is nothing to do,
    // and so is a download of a model outside the catalog with no spec, or one that is not valid.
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
    // The models whose delete was refused because a turn is answering with them; only while they are ready.
    mutable QSet<QString> m_inUse;
    QTimer m_look; // the library tells its progress several times a second: looked at once in a while
    QList<MachineModelReport> m_last;
};

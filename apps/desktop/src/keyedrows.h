#pragma once

#include <QAbstractListModel>
#include <QVariantList>

// A list of maps with an `id` each, as the single role `row`. A new list touches only what changed between the rows that stay at
// its start and at its end, so a row that leaves or enters does not move the reader nor redraw the others.
class KeyedRows : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(int count READ rowCount NOTIFY countChanged)

public:
    explicit KeyedRows(QObject *parent = nullptr) : QAbstractListModel(parent) {}

    int rowCount(const QModelIndex &parent = {}) const override { return parent.isValid() ? 0 : int(m_rows.size()); }
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override { return {{Qt::UserRole, "row"}}; }

    const QVariantList &rows() const { return m_rows; }
    // The place of the first row with that value in that field, -1 for none.
    Q_INVOKABLE int find(const QString &field, const QVariant &value) const;
    void setRows(const QVariantList &rows);

signals:
    void countChanged();

private:
    QVariantList m_rows;
};

#include "keyedrows.h"

QVariant KeyedRows::data(const QModelIndex &index, int role) const {
    return index.isValid() && index.row() < m_rows.size() && role == Qt::UserRole ? m_rows.at(index.row()) : QVariant();
}

int KeyedRows::find(const QString &field, const QVariant &value) const {
    for (int i = 0; i < m_rows.size(); ++i)
        if (m_rows.at(i).toMap().value(field) == value)
            return i;
    return -1;
}

void KeyedRows::setRows(const QVariantList &rows) {
    const auto same = [](const QVariant &left, const QVariant &right) { return left.toMap().value("id") == right.toMap().value("id"); };
    const int before = int(m_rows.size()), after = int(rows.size()), shorter = qMin(before, after);
    int head = 0, tail = 0;
    while (head < shorter && same(m_rows[head], rows[head]))
        ++head;
    while (tail < shorter - head && same(m_rows[before - 1 - tail], rows[after - 1 - tail]))
        ++tail;
    if (head + tail < before) {
        beginRemoveRows({}, head, before - tail - 1);
        m_rows.erase(m_rows.begin() + head, m_rows.end() - tail);
        endRemoveRows();
    }
    if (head + tail < after) {
        beginInsertRows({}, head, after - tail - 1);
        for (int i = head; i < after - tail; ++i)
            m_rows.insert(i, rows[i]);
        endInsertRows();
    }
    for (int i = 0; i < after; ++i)
        if (m_rows[i] != rows[i]) {
            m_rows[i] = rows[i];
            emit dataChanged(index(i), index(i));
        }
    if (before != after)
        emit countChanged();
}

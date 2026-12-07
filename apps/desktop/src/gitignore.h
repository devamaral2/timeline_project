#pragma once

#include <QList>
#include <QRegularExpression>
#include <QString>

// The rules of one .gitignore file (the root one of a folder that is not a repository, where
// `git ls-files` cannot say what is ignored): comments, `!` negation, `dir/` (folders only),
// a leading or inner `/` (anchored to the folder), `*`, `?`, `[...]` and `**`. The last rule
// that matches wins. Only the file given is read: nested .gitignore files and the global
// excludes are not (git does that for a repository).
class GitIgnore {
public:
    GitIgnore() = default;
    explicit GitIgnore(const QString &text);

    // `relativePath` uses '/' and has no leading one; `isDir` says what it names.
    bool ignores(const QString &relativePath, bool isDir) const;
    bool isEmpty() const { return m_rules.isEmpty(); }

private:
    struct Rule {
        QRegularExpression pattern;
        bool negated = false;
        bool dirOnly = false;
    };
    static QString toRegex(const QString &glob);

    QList<Rule> m_rules;
};

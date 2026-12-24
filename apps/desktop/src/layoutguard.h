#pragma once

#include <QObject>
#include <QQuickWindow>

// Works around a crash of Qt Quick Layouts before Qt 6.7 (Linux Mint 22 has 6.4): a layout whose
// child was deleted keeps a pointer to it until the next frame, so a resize that arrives first
// (a minimised window coming back after its lists were refreshed) reads freed memory. Later
// versions update the layout inside the resize. Here, the layouts of the window are brought up to
// date just before it is resized. With a later Qt it does nothing.
class LayoutGuard : public QObject {
public:
    explicit LayoutGuard(QQuickWindow *window, QObject *parent = nullptr);

    bool eventFilter(QObject *object, QEvent *event) override;
};

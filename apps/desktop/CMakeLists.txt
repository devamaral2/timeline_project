cmake_minimum_required(VERSION 3.21)
project(candeia VERSION 0.4.1 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

find_package(Qt6 REQUIRED COMPONENTS Core Gui Network Qml Quick QuickControls2 DBus Test WebEngineQuick)

# Everything but main.cpp, shared by the app and the tests, so each source
# compiles once and a new file in src/ needs no line here.
file(GLOB candeia_sources CONFIGURE_DEPENDS src/*.cpp src/*.h)
list(REMOVE_ITEM candeia_sources ${CMAKE_SOURCE_DIR}/src/main.cpp)
add_library(candeia_core STATIC ${candeia_sources})
target_include_directories(candeia_core PUBLIC src)
target_link_libraries(candeia_core PUBLIC
  Qt6::Core Qt6::Gui Qt6::Network Qt6::Qml Qt6::Quick Qt6::QuickControls2 Qt6::DBus)
target_compile_options(candeia_core PUBLIC -Wall -Wextra)
# With Makefiles, moc learns about a header only from the previous moc run, so a
# QObject class added after the first build would link without its moc output.
# CMake re-runs this file whenever the glob above changes; forget moc's
# timestamp then, so it runs again.
file(REMOVE ${CMAKE_BINARY_DIR}/candeia_core_autogen/timestamp)

# The resource file is generated from what is in src/, so a new QML file or
# catalog needs no line anywhere (tickets add files without touching a shared
# qrc). Aliases drop the src/ prefix: qrc:/Main.qml, :/i18n/en.json.
file(GLOB candeia_resources CONFIGURE_DEPENDS
  RELATIVE ${CMAKE_SOURCE_DIR}/src src/*.qml src/i18n/*.json src/fonts/*.ttf src/marks/*.png)
set(candeia_qrc "<RCC>\n  <qresource prefix=\"/\">\n")
foreach(resource ${candeia_resources})
  string(APPEND candeia_qrc
    "    <file alias=\"${resource}\">${CMAKE_SOURCE_DIR}/src/${resource}</file>\n")
endforeach()
# The catalog of the models this computer can download is ONE data file, shared with the API
# (packages/contracts/src/local-models.json, ADR 0093): the app embeds it here and reads it at start.
set(candeia_catalog ${CMAKE_SOURCE_DIR}/../../packages/contracts/src/local-models.json)
if(NOT EXISTS ${candeia_catalog})
  message(FATAL_ERROR "The catalog of local models is not at ${candeia_catalog}: build from a checkout of the repository.")
endif()
string(APPEND candeia_qrc
  "    <file alias=\"candeia.svg\">${CMAKE_SOURCE_DIR}/share/candeia.svg</file>\n"
  "    <file alias=\"local-models.json\">${candeia_catalog}</file>\n"
  "  </qresource>\n</RCC>\n")
file(CONFIGURE OUTPUT ${CMAKE_BINARY_DIR}/resources.qrc CONTENT "${candeia_qrc}" @ONLY)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${CMAKE_SOURCE_DIR}/share/candeia.svg ${candeia_catalog})
qt_add_resources(candeia_resource_sources ${CMAKE_BINARY_DIR}/resources.qrc)
add_library(candeia_resources OBJECT ${candeia_resource_sources})
target_link_libraries(candeia_resources PRIVATE Qt6::Core)

add_executable(candeia src/main.cpp $<TARGET_OBJECTS:candeia_resources>)
# Only the app links WebEngine (main.cpp initialises it); the tests never load
# it, so BrowserWebView.qml's import is resolved only in a real window.
target_link_libraries(candeia PRIVATE candeia_core Qt6::WebEngineQuick)
# The version the app reports (`candeia --version`, the computer's report) is the package's.
target_compile_definitions(candeia PRIVATE CANDEIA_VERSION="${PROJECT_VERSION}")

# Every tests/*_tests.cpp is its own executable and its own ctest entry, so a
# ticket adds its file and never edits another's. They all carry the resources
# (the window tests load qrc:/Main.qml) and tests/testsupport.cpp.
option(CANDEIA_TESTS "Build the tests" ON)
if(CANDEIA_TESTS)
enable_testing()
file(GLOB candeia_test_sources CONFIGURE_DEPENDS tests/*_tests.cpp)
add_library(candeia_testsupport STATIC tests/testsupport.cpp tests/testsupport.h)
target_include_directories(candeia_testsupport PUBLIC tests)
target_link_libraries(candeia_testsupport PUBLIC candeia_core Qt6::Test)
# The bodies both sides of the API are checked against (packages/contracts tests them against the schemas).
target_compile_definitions(candeia_testsupport PUBLIC
  CANDEIA_CONTRACT_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/../../packages/contracts/fixtures"
  # What the web's own rules answer, generated from its code (scripts/mobile): the Android app and this one repeat them.
  CANDEIA_WEB_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/../mobile/app/src/test/resources/fixtures")
foreach(test_source ${candeia_test_sources})
  get_filename_component(test_name ${test_source} NAME_WE)
  add_executable(${test_name} ${test_source} $<TARGET_OBJECTS:candeia_resources>)
  target_link_libraries(${test_name} PRIVATE candeia_testsupport)
  add_test(NAME ${test_name} COMMAND ${test_name})
  # Its own data and settings folders: on a computer that has the app, the person's models and settings are not the tests' to read.
  set(test_home "${CMAKE_BINARY_DIR}/test-home/${test_name}")
  set_tests_properties(${test_name} PROPERTIES
    ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QT_FORCE_STDERR_LOGGING=1;XDG_DATA_HOME=${test_home}/data;XDG_CONFIG_HOME=${test_home}/config")
endforeach()
# This one runs the real program, twice.
target_compile_definitions(oneapp_tests PRIVATE CANDEIA_BINARY="$<TARGET_FILE:candeia>")
add_dependencies(oneapp_tests candeia)
endif()

# `cmake --install build --prefix ~/.local` puts the app in the launcher
# before it is packaged; a package installs the same files under /usr.
include(GNUInstallDirs)
install(TARGETS candeia RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})
install(FILES share/candeia.desktop DESTINATION ${CMAKE_INSTALL_DATADIR}/applications)
install(FILES share/candeia.svg DESTINATION ${CMAKE_INSTALL_DATADIR}/icons/hicolor/scalable/apps)
install(FILES src/fonts/Figtree-OFL.txt src/fonts/JetBrainsMono-OFL.txt src/fonts/Newsreader-OFL.txt
  DESTINATION ${CMAKE_INSTALL_DOCDIR})

# The .deb of Linux Mint 22 (bin/package). The libraries come from what the binary links; the QML
# modules and the commands it runs are named here, since nothing links them.
set(CPACK_GENERATOR DEB)
set(CPACK_PACKAGE_NAME candeia)
set(CPACK_PACKAGE_CONTACT "devamaral2 <devamaral2@users.noreply.github.com>")
set(CPACK_PACKAGE_DESCRIPTION_SUMMARY "Chat tasks, agenda and artifacts of your Candeia server")
set(CPACK_DEBIAN_PACKAGE_DESCRIPTION "The desktop window of a Candeia server, driven from the keyboard: chats with the
assistant and with the local Claude Code, the day's agenda, and the artifacts.")
set(CPACK_PACKAGING_INSTALL_PREFIX /usr)
set(CPACK_STRIP_FILES ON)
set(CPACK_DEBIAN_FILE_NAME DEB-DEFAULT)
set(CPACK_DEBIAN_PACKAGE_SECTION utils)
set(CPACK_DEBIAN_PACKAGE_SHLIBDEPS ON)
string(JOIN ", " CPACK_DEBIAN_PACKAGE_DEPENDS
  qml6-module-qtqml qml6-module-qtqml-models qml6-module-qtqml-workerscript qml6-module-qtquick
  qml6-module-qtquick-controls qml6-module-qtquick-dialogs qml6-module-qtquick-layouts
  qml6-module-qtquick-shapes qml6-module-qtquick-templates qml6-module-qtquick-window
  qml6-module-qtwebengine qml6-module-qt-labs-folderlistmodel libqt6svg6 git libsecret-tools
  libnotify-bin)
# The system's file dialog, the keyring's service and the light or dark setting; Mint has them already.
set(CPACK_DEBIAN_PACKAGE_RECOMMENDS "qt6-gtk-platformtheme, gnome-keyring, xdg-desktop-portal-xapp | xdg-desktop-portal-gtk")
include(CPack)

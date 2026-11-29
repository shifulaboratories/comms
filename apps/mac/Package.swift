// swift-tools-version:5.9
//
// The Comms Mac app: a menu bar app that turns a Mac into a Comms server.
// Build the real, double-clickable app with scripts/build.sh; `swift build`
// alone compiles the executable without the bundled server and runtimes.
import PackageDescription

let package = Package(
    name: "CommsMac",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "CommsMac",
            path: "Sources/CommsMac",
            linkerSettings: [.linkedLibrary("sqlite3")]
        ),
    ]
)

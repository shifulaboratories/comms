import Foundation

/// Where everything lives.
///
/// Read-only things ship inside the app bundle (`Contents/Resources`):
///   runtime/node/bin/node      Node.js
///   runtime/postgres/{bin,lib,share}
///   runtime/valkey/valkey-server   (Redis-compatible)
///   server/                    the built Comms workspace
///
/// Everything the app writes goes to the user's Library, so the app itself can
/// be replaced on update without touching data:
///   ~/Library/Application Support/Comms/   database, queue data, files, settings
///   ~/Library/Logs/Comms/                  one log per service
enum Paths {
    /// `COMMS_RESOURCES_DIR` lets a developer run the bare executable
    /// (`swift run`) against a resources folder made by scripts/build.sh.
    static let resources: URL = {
        if let dir = ProcessInfo.processInfo.environment["COMMS_RESOURCES_DIR"] {
            return URL(fileURLWithPath: dir, isDirectory: true)
        }
        return Bundle.main.resourceURL ?? URL(fileURLWithPath: ".", isDirectory: true)
    }()

    static var runtime: URL { resources.appendingPathComponent("runtime", isDirectory: true) }
    static var server: URL { resources.appendingPathComponent("server", isDirectory: true) }
    static var node: URL { runtime.appendingPathComponent("node/bin/node") }
    static var postgresBin: URL { runtime.appendingPathComponent("postgres/bin", isDirectory: true) }
    static var valkey: URL { runtime.appendingPathComponent("valkey/valkey-server") }

    static let support: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("Comms", isDirectory: true)
    }()

    static var postgresData: URL { support.appendingPathComponent("postgres", isDirectory: true) }
    static var valkeyData: URL { support.appendingPathComponent("valkey", isDirectory: true) }
    /// Photos and files from conversations (Comms' STORAGE_DIR), so no S3 bucket is needed.
    static var files: URL { support.appendingPathComponent("files", isDirectory: true) }
    static var tools: URL { support.appendingPathComponent("bin", isDirectory: true) }
    static var run: URL { support.appendingPathComponent("run", isDirectory: true) }
    static var settings: URL { support.appendingPathComponent("settings.json") }
    /// Read by Comms (COMMS_LOCAL_BLUEBUBBLES_FILE) for one-click connect.
    static var localBlueBubbles: URL { support.appendingPathComponent("bluebubbles.json") }

    static let logs: URL = {
        let base = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("Logs/Comms", isDirectory: true)
    }()

    static func prepare() throws {
        let fm = FileManager.default
        for dir in [support, valkeyData, files, tools, run, logs] {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        // The database, queue and settings hold secrets: owner-only.
        try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: support.path)
    }

    /// True when the bundled server and runtimes are present (a real build).
    static var hasBundledServer: Bool {
        let fm = FileManager.default
        return fm.isExecutableFile(atPath: node.path)
            && fm.isExecutableFile(atPath: postgresBin.appendingPathComponent("postgres").path)
            && fm.isExecutableFile(atPath: valkey.path)
            && fm.fileExists(atPath: server.appendingPathComponent("apps/web/.next").path)
    }
}

extension FileManager {
    /// Write data readable by this user only.
    func writePrivate(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: .atomic)
        try setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }
}

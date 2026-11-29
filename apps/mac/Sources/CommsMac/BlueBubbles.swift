import AppKit
import Foundation
import SQLite3

/// BlueBubbles Server on this Mac: find it, install it, read its settings,
/// and check that it answers.
enum BlueBubbles {
    enum Status: Equatable {
        case notInstalled
        /// Installed but not answering (not open yet, or still on its own setup screens).
        case notRunning
        /// Answering, but we don't have a password that works.
        case needsPassword(port: Int)
        case ready(url: String, password: String, version: String?)

        var isReady: Bool {
            if case .ready = self { return true }
            return false
        }
    }

    static let releasesAPI = URL(string: "https://api.github.com/repos/BlueBubblesApp/bluebubbles-server/releases/latest")!
    static let defaultPort = 1234

    static var installedApp: URL? {
        let fm = FileManager.default
        let candidates = [
            URL(fileURLWithPath: "/Applications/BlueBubbles.app"),
            fm.homeDirectoryForCurrentUser.appendingPathComponent("Applications/BlueBubbles.app"),
        ]
        if let found = candidates.first(where: { fm.fileExists(atPath: $0.path) }) { return found }
        for bundleID in ["com.BlueBubbles.BlueBubbles-Server", "com.bluebubbles.server"] {
            if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) { return url }
        }
        return nil
    }

    static var isRunning: Bool {
        NSWorkspace.shared.runningApplications.contains {
            $0.localizedName == "BlueBubbles" || $0.bundleURL?.lastPathComponent == "BlueBubbles.app"
        }
    }

    // MARK: Settings BlueBubbles saved

    /// BlueBubbles Server (Electron) keeps its settings in a small SQLite
    /// database: table `config`, one row per setting (`name`, `value`).
    static var configDatabase: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/bluebubbles-server/config.db")
    }

    static func savedSettings() -> (password: String?, port: Int?) {
        var db: OpaquePointer?
        guard sqlite3_open_v2(configDatabase.path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else {
            sqlite3_close(db)
            return (nil, nil)
        }
        defer { sqlite3_close(db) }
        sqlite3_busy_timeout(db, 1000)

        func value(_ name: String) -> String? {
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, "SELECT value FROM config WHERE name = ?", -1, &stmt, nil) == SQLITE_OK
            else { return nil }
            defer { sqlite3_finalize(stmt) }
            let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
            sqlite3_bind_text(stmt, 1, name, -1, transient)
            guard sqlite3_step(stmt) == SQLITE_ROW, let text = sqlite3_column_text(stmt, 0) else { return nil }
            let result = String(cString: text).trimmingCharacters(in: .whitespacesAndNewlines)
            return result.isEmpty ? nil : result
        }
        return (value("password"), value("socket_port").flatMap { Int($0) })
    }

    // MARK: Talking to it

    enum Answer {
        case ok(version: String?)
        case wrongPassword
        case unreachable
    }

    static func check(port: Int, password: String) async -> Answer {
        var components = URLComponents(string: "http://127.0.0.1:\(port)/api/v1/server/info")!
        components.queryItems = [URLQueryItem(name: "password", value: password)]
        var request = URLRequest(url: components.url!)
        request.timeoutInterval = 4
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse
        else { return .unreachable }
        if http.statusCode == 401 || http.statusCode == 403 { return .wrongPassword }
        guard (200..<300).contains(http.statusCode) else { return .unreachable }
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        let info = json?["data"] as? [String: Any]
        return .ok(version: info?["server_version"] as? String)
    }

    /// Work out where BlueBubbles stands, trying a typed password before the saved one.
    static func status(passwordOverride: String?, portOverride: Int?) async -> Status {
        guard installedApp != nil || isRunning else { return .notInstalled }
        let saved = savedSettings()
        let port = portOverride ?? saved.port ?? defaultPort
        let passwords = [passwordOverride, saved.password].compactMap { $0 }.filter { !$0.isEmpty }

        var reachable = false
        for password in passwords {
            switch await check(port: port, password: password) {
            case .ok(let version):
                return .ready(url: "http://localhost:\(port)", password: password, version: version)
            case .wrongPassword:
                reachable = true
            case .unreachable:
                break
            }
        }
        if reachable || Probe.isListening(port: port) { return .needsPassword(port: port) }
        return .notRunning
    }

    /// Tell Comms about the local server (or that there isn't one).
    static func publish(_ status: Status) {
        if case .ready(let url, let password, _) = status {
            let body: [String: String] = ["serverUrl": url, "password": password]
            if let data = try? JSONSerialization.data(withJSONObject: body) {
                try? FileManager.default.writePrivate(data, to: Paths.localBlueBubbles)
            }
        } else {
            try? FileManager.default.removeItem(at: Paths.localBlueBubbles)
        }
    }

    static func open() {
        guard let app = installedApp else { return }
        NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration())
    }

    // MARK: Installing

    /// Download the latest BlueBubbles Server and copy it into Applications.
    /// Returns where it was installed.
    static func install(progress: @escaping @MainActor (String) -> Void) async throws -> URL {
        await progress("Finding the latest BlueBubbles…")
        var request = URLRequest(url: releasesAPI)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("Comms-Mac", forHTTPHeaderField: "User-Agent")
        let (data, _) = try await URLSession.shared.data(for: request)
        guard let release = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let assets = release["assets"] as? [[String: Any]]
        else { throw InstallError.noDownload }

        let dmgs = assets.compactMap { asset -> (name: String, url: URL)? in
            guard let name = asset["name"] as? String, name.lowercased().hasSuffix(".dmg"),
                  let link = asset["browser_download_url"] as? String, let url = URL(string: link)
            else { return nil }
            return (name, url)
        }
        guard let dmg = pickDMG(dmgs.map(\.name)).flatMap({ name in dmgs.first { $0.name == name } })
        else { throw InstallError.noDownload }

        await progress("Downloading BlueBubbles…")
        let (downloaded, _) = try await URLSession.shared.download(from: dmg.url)
        let work = FileManager.default.temporaryDirectory.appendingPathComponent("comms-bb-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: work) }
        let image = work.appendingPathComponent(dmg.name)
        try FileManager.default.moveItem(at: downloaded, to: image)

        await progress("Installing BlueBubbles…")
        let mount = work.appendingPathComponent("mnt")
        try FileManager.default.createDirectory(at: mount, withIntermediateDirectories: true)
        let hdiutil = URL(fileURLWithPath: "/usr/bin/hdiutil")
        let attach = try await Command.run(hdiutil, ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount.path, image.path])
        guard attach.status == 0 else { throw InstallError.failed(attach.output) }
        let copied: Result<URL, Error>
        do {
            copied = .success(try await copyApp(from: mount))
        } catch {
            copied = .failure(error)
        }
        _ = try? await Command.run(hdiutil, ["detach", "-force", mount.path])
        return try copied.get()
    }

    private static func copyApp(from mount: URL) async throws -> URL {
        let contents = try FileManager.default.contentsOfDirectory(at: mount, includingPropertiesForKeys: nil)
        guard let app = contents.first(where: { $0.pathExtension == "app" }) else { throw InstallError.noDownload }

        // /Applications needs an admin account; fall back to ~/Applications.
        var destinationDir = URL(fileURLWithPath: "/Applications")
        if !FileManager.default.isWritableFile(atPath: destinationDir.path) {
            destinationDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications")
            try FileManager.default.createDirectory(at: destinationDir, withIntermediateDirectories: true)
        }
        let destination = destinationDir.appendingPathComponent("BlueBubbles.app")
        if FileManager.default.fileExists(atPath: destination.path) {
            try FileManager.default.removeItem(at: destination)
        }
        let ditto = try await Command.run(URL(fileURLWithPath: "/usr/bin/ditto"), [app.path, destination.path])
        guard ditto.status == 0 else { throw InstallError.failed(ditto.output) }
        return destination
    }

    /// Prefer the build for this Mac's chip, then a universal one.
    static func pickDMG(_ names: [String]) -> String? {
        #if arch(arm64)
        let mine = ["arm64", "apple", "silicon"], other = ["x64", "x86", "intel", "amd64"]
        #else
        let mine = ["x64", "x86", "intel", "amd64"], other = ["arm64", "apple", "silicon"]
        #endif
        let lower = names.map { ($0, $0.lowercased()) }
        if let match = lower.first(where: { n in mine.contains { n.1.contains($0) } }) { return match.0 }
        if let match = lower.first(where: { n in !other.contains { n.1.contains($0) } }) { return match.0 }
        return names.first
    }

    enum InstallError: LocalizedError {
        case noDownload
        case failed(String)

        var errorDescription: String? {
            switch self {
            case .noDownload:
                return "Couldn't find a BlueBubbles download. Get it from bluebubbles.app instead, then come back."
            case .failed(let output):
                return "Installing BlueBubbles failed: \(output.suffix(300))"
            }
        }
    }
}

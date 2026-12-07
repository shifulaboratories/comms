import AppKit
import CryptoKit
import Foundation

/// Keeps Comms for Mac current from GitHub Releases.
///
/// - Looks for a newer release on launch and every six hours (switch off in
///   Settings → Updates), and says so in the menu bar. It never installs on
///   its own: an update restarts Comms, so a person chooses when.
/// - Installing downloads the disk image for this Mac's chip, checks it
///   (GitHub's SHA-256 for the file, the code signature, the bundle id, and
///   the same Developer ID team as this copy when this copy has one), then
///   quits Comms cleanly, swaps the app and opens the new one.
/// - Data lives in ~/Library/Application Support/Comms, outside the app, so
///   it carries over untouched. The replaced app is kept as
///   Application Support/Comms/previous/Comms.app for a manual roll back.
@MainActor
final class Updater: ObservableObject {
    struct Release: Equatable {
        var version: String
        var notesURL: URL
        var download: URL
        var sha256: String?
    }

    enum State: Equatable {
        case idle
        case checking
        case upToDate
        case available(Release)
        case downloading
        case installing
        case failed(String)
    }

    @Published private(set) var state: State = .idle
    @Published private(set) var lastChecked: Date?

    static let repo = "shifulaboratories/comms"
    private static let autoCheckKey = "checkForUpdates"

    var autoCheck: Bool {
        get { UserDefaults.standard.object(forKey: Self.autoCheckKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: Self.autoCheckKey)
            objectWillChange.send()
        }
    }

    var currentVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    }

    var available: Release? {
        if case .available(let release) = state { return release }
        return nil
    }

    private var timer: Timer?

    func start() {
        guard Bundle.main.bundleURL.pathExtension == "app" else { return } // `swift run`
        if autoCheck { Task { await check(quietly: true) } }
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 60 * 60, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.autoCheck else { return }
                await self.check(quietly: true)
            }
        }
    }

    // MARK: Checking

    func check(quietly: Bool = false) async {
        switch state {
        case .downloading, .installing, .checking: return
        default: break
        }
        state = .checking
        do {
            let release = try await Self.latestRelease()
            lastChecked = Date()
            if let release, Self.isNewer(release.version, than: currentVersion) {
                state = .available(release)
            } else {
                state = .upToDate
            }
        } catch {
            // A quiet check that fails (offline, rate limited) just tries again later.
            state = quietly ? .idle : .failed("Couldn't check for updates: \(error.localizedDescription)")
        }
    }

    static var assetName: String {
        #if arch(arm64)
        return "Comms-for-Mac-Apple-Silicon.dmg"
        #else
        return "Comms-for-Mac-Intel.dmg"
        #endif
    }

    private static func latestRelease() async throws -> Release? {
        var request = URLRequest(url: URL(string: "https://api.github.com/repos/\(repo)/releases/latest")!)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("Comms-for-Mac", forHTTPHeaderField: "User-Agent")
        request.timeoutInterval = 20
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { return nil } // no release published yet
        guard status == 200 else { throw UpdateError.message("GitHub answered \(status).") }

        struct Asset: Decodable {
            let name: String
            let browser_download_url: URL
            let digest: String?
        }
        struct Payload: Decodable {
            let tag_name: String
            let html_url: URL
            let draft: Bool
            let prerelease: Bool
            let assets: [Asset]
        }
        let payload = try JSONDecoder().decode(Payload.self, from: data)
        guard !payload.draft, !payload.prerelease,
              let asset = payload.assets.first(where: { $0.name == assetName })
        else { return nil } // the release is still being built, or has no Mac app
        let version = payload.tag_name.hasPrefix("v") ? String(payload.tag_name.dropFirst()) : payload.tag_name
        let sha = asset.digest.flatMap { $0.hasPrefix("sha256:") ? String($0.dropFirst(7)) : nil }
        return Release(version: version, notesURL: payload.html_url, download: asset.browser_download_url, sha256: sha)
    }

    /// "0.10.0" > "0.9.3"; anything after a "-" (a pre-release) sorts lower.
    nonisolated static func isNewer(_ candidate: String, than current: String) -> Bool {
        func parts(_ v: String) -> ([Int], Bool) {
            let core = v.split(separator: "-", maxSplits: 1)
            let numbers = core.first.map { $0.split(separator: ".").map { Int($0) ?? 0 } } ?? []
            return (numbers, core.count > 1)
        }
        let (a, aPre) = parts(candidate)
        let (b, bPre) = parts(current)
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0
            let y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return !aPre && bPre
    }

    // MARK: Installing

    func install() async {
        guard let release = available else { return }
        do {
            let work = FileManager.default.temporaryDirectory
                .appendingPathComponent("comms-update-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)

            try Self.checkCanReplaceItself()
            state = .downloading
            let dmg = try await download(release.download, to: work.appendingPathComponent("Comms.dmg"))
            if let expected = release.sha256 {
                let actual = try Self.sha256(of: dmg)
                guard actual.lowercased() == expected.lowercased() else {
                    throw UpdateError.message("The download didn't match GitHub's checksum. Nothing was changed.")
                }
            }

            state = .installing
            let newApp = try await Self.extractApp(from: dmg, into: work)
            try await Self.verify(newApp, expectedVersion: release.version)
            try Self.scheduleSwap(newApp: newApp)
            // Stops the database cleanly (see applicationShouldTerminate), then
            // the helper swaps the app and opens it.
            NSApp.terminate(nil)
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    private func download(_ url: URL, to destination: URL) async throws -> URL {
        let (file, response) = try await URLSession.shared.download(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw UpdateError.message("The download failed. Try again in a minute.")
        }
        try? FileManager.default.removeItem(at: destination)
        try FileManager.default.moveItem(at: file, to: destination)
        return destination
    }

    nonisolated private static func sha256(of file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private static func extractApp(from dmg: URL, into work: URL) async throws -> URL {
        let mount = work.appendingPathComponent("mount", isDirectory: true)
        try FileManager.default.createDirectory(at: mount, withIntermediateDirectories: true)
        let attach = try await Command.run(
            URL(fileURLWithPath: "/usr/bin/hdiutil"),
            ["attach", dmg.path, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount.path]
        )
        guard attach.status == 0 else { throw UpdateError.message("Couldn't open the downloaded disk image.") }
        defer {
            Task.detached {
                _ = try? await Command.run(URL(fileURLWithPath: "/usr/bin/hdiutil"), ["detach", mount.path, "-force"])
            }
        }
        let source = mount.appendingPathComponent("Comms.app")
        guard FileManager.default.fileExists(atPath: source.path) else {
            throw UpdateError.message("The disk image has no Comms.app in it.")
        }
        let copy = work.appendingPathComponent("Comms.app")
        let ditto = try await Command.run(URL(fileURLWithPath: "/usr/bin/ditto"), [source.path, copy.path])
        guard ditto.status == 0 else { throw UpdateError.message("Couldn't copy the new version.") }
        return copy
    }

    /// The swap moves the app inside its folder, so both must be writable by
    /// this user. Usually true for /Applications on a Mac you administer.
    private static func checkCanReplaceItself() throws {
        let app = Bundle.main.bundleURL
        let fm = FileManager.default
        guard fm.isWritableFile(atPath: app.deletingLastPathComponent().path),
              fm.isWritableFile(atPath: app.path)
        else {
            throw UpdateError.message(
                "Comms can't replace itself in \(app.deletingLastPathComponent().path). Download the new version from the release page and drag it to Applications."
            )
        }
    }

    /// Refuse anything that isn't intact, isn't Comms, or (when this copy is
    /// Developer ID signed) isn't signed by the same team.
    private static func verify(_ app: URL, expectedVersion: String) async throws {
        let codesign = URL(fileURLWithPath: "/usr/bin/codesign")
        let check = try await Command.run(codesign, ["--verify", "--deep", "--strict", app.path])
        guard check.status == 0 else { throw UpdateError.message("The new version's signature didn't check out. Nothing was changed.") }

        guard let info = Bundle(url: app)?.infoDictionary,
              info["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier
        else { throw UpdateError.message("The download isn't Comms for Mac. Nothing was changed.") }
        if let version = info["CFBundleShortVersionString"] as? String, version != expectedVersion {
            throw UpdateError.message("The download is version \(version), not \(expectedVersion). Nothing was changed.")
        }

        if let team = await teamIdentifier(of: Bundle.main.bundleURL) {
            guard await teamIdentifier(of: app) == team else {
                throw UpdateError.message("The new version isn't signed by the same developer. Nothing was changed.")
            }
        }
    }

    private static func teamIdentifier(of app: URL) async -> String? {
        guard let result = try? await Command.run(URL(fileURLWithPath: "/usr/bin/codesign"), ["-dv", app.path]) else {
            return nil
        }
        for line in result.output.split(separator: "\n") where line.hasPrefix("TeamIdentifier=") {
            let value = line.dropFirst("TeamIdentifier=".count)
            return value == "not set" ? nil : String(value)
        }
        return nil
    }

    /// A small helper that outlives this process: wait for Comms to quit,
    /// keep the old app as `previous`, put the new one in its place, open it.
    private static func scheduleSwap(newApp: URL) throws {
        let target = Bundle.main.bundleURL
        let previous = Paths.support.appendingPathComponent("previous", isDirectory: true)
        try FileManager.default.createDirectory(at: previous, withIntermediateDirectories: true)
        let log = Paths.logs.appendingPathComponent("update.log")
        let script = """
        #!/bin/bash
        # Written by Comms for Mac to install an update. Safe to delete.
        pid="$1"; new="$2"; target="$3"; previous="$4"
        for _ in $(seq 1 240); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
        rm -rf "$previous/Comms.app"
        if mv "$target" "$previous/Comms.app" && /usr/bin/ditto "$new" "$target"; then
          echo "$(date): updated $target"
        else
          echo "$(date): update failed; putting the previous version back"
          [ -d "$target" ] || mv "$previous/Comms.app" "$target"
        fi
        rm -rf "$(dirname "$new")"
        /usr/bin/open "$target"
        """
        let scriptURL = newApp.deletingLastPathComponent().appendingPathComponent("install.sh")
        try script.write(to: scriptURL, atomically: true, encoding: .utf8)

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.arguments = [
            scriptURL.path,
            String(ProcessInfo.processInfo.processIdentifier),
            newApp.path,
            target.path,
            previous.path,
        ]
        FileManager.default.createFile(atPath: log.path, contents: nil)
        if let handle = try? FileHandle(forWritingTo: log) {
            handle.seekToEndOfFile()
            proc.standardOutput = handle
            proc.standardError = handle
        }
        try proc.run()
    }

    enum UpdateError: LocalizedError {
        case message(String)
        var errorDescription: String? {
            if case .message(let text) = self { return text }
            return nil
        }
    }
}

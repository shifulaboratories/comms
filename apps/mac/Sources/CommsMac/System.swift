import AppKit
import Foundation
import ServiceManagement
import SystemConfiguration

/// The Mac-level settings a server needs: open at login, stay awake, come back
/// after a power cut.
enum MacSystem {
    // MARK: Open at login

    static var opensAtLogin: Bool {
        SMAppService.mainApp.status == .enabled
    }

    static func setOpensAtLogin(_ on: Bool) throws {
        if on {
            if SMAppService.mainApp.status != .enabled { try SMAppService.mainApp.register() }
        } else {
            try SMAppService.mainApp.unregister()
        }
    }

    // MARK: Stay awake

    private static var awakeActivity: NSObjectProtocol?

    /// Keep the Mac from idle-sleeping while Comms runs. The display may still
    /// turn off, which is fine.
    static func keepAwake(_ on: Bool) {
        if on, awakeActivity == nil {
            awakeActivity = ProcessInfo.processInfo.beginActivity(
                options: [.idleSystemSleepDisabled, .suddenTerminationDisabled],
                reason: "Comms is serving your team's inbox"
            )
        } else if !on, let activity = awakeActivity {
            ProcessInfo.processInfo.endActivity(activity)
            awakeActivity = nil
        }
    }

    // MARK: Restart after a power failure

    static func restartsAfterPowerFailure() async -> Bool {
        guard let result = try? await Command.run(URL(fileURLWithPath: "/usr/bin/pmset"), ["-g"]) else { return false }
        return result.output.split(separator: "\n").contains {
            let parts = $0.split(separator: " ", omittingEmptySubsequences: true)
            return parts.first == "autorestart" && parts.last == "1"
        }
    }

    /// Asks for an administrator password (macOS shows its own prompt).
    static func enableRestartAfterPowerFailure() -> String? {
        var error: NSDictionary?
        let script = NSAppleScript(source: "do shell script \"/usr/bin/pmset -a autorestart 1\" with administrator privileges")
        script?.executeAndReturnError(&error)
        if let error, (error[NSAppleScript.errorNumber] as? Int) != -128 { // -128: user cancelled
            return error[NSAppleScript.errorMessage] as? String ?? "Couldn't change the power setting."
        }
        return nil
    }

    static func openUsersAndGroups() {
        let modern = URL(string: "x-apple.systempreferences:com.apple.Users-Groups-Settings.extension")!
        if !NSWorkspace.shared.open(modern) {
            NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preferences.users")!)
        }
    }

    static func openMessages() {
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.MobileSMS") {
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
        }
    }

    // MARK: Network name

    /// "Williams-Mac-mini.local": how teammates on the same network reach this Mac.
    static var localHostName: String? {
        guard let name = SCDynamicStoreCopyLocalHostName(nil) as String? else { return nil }
        return "\(name).local"
    }

    // MARK: Installed location

    /// True when the app runs from the disk image or a quarantine-translocated
    /// copy, where "open at login" and updates won't work.
    static var runningOutsideApplications: Bool {
        let path = Bundle.main.bundlePath
        return path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/")
    }

    /// Copy this app into /Applications and relaunch from there.
    static func moveToApplications() throws {
        let fm = FileManager.default
        let source = URL(fileURLWithPath: Bundle.main.bundlePath)
        var dir = URL(fileURLWithPath: "/Applications")
        if !fm.isWritableFile(atPath: dir.path) {
            dir = fm.homeDirectoryForCurrentUser.appendingPathComponent("Applications")
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        let destination = dir.appendingPathComponent(source.lastPathComponent)
        if fm.fileExists(atPath: destination.path) { try fm.removeItem(at: destination) }
        let ditto = Process()
        ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        ditto.arguments = [source.path, destination.path]
        try ditto.run()
        ditto.waitUntilExit()
        guard ditto.terminationStatus == 0 else {
            throw ServiceError.failed("Couldn't copy Comms into \(dir.path).")
        }
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: destination, configuration: config) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
}

/// cloudflared, fetched on first use, for reaching Comms from outside the
/// office (and for Claude / ChatGPT connectors, which need https).
enum Cloudflared {
    static var binary: URL { Paths.tools.appendingPathComponent("cloudflared") }

    static var downloadURL: URL {
        #if arch(arm64)
        let arch = "arm64"
        #else
        let arch = "amd64"
        #endif
        return URL(string: "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-\(arch).tgz")!
    }

    static func ensureInstalled() async throws {
        if FileManager.default.isExecutableFile(atPath: binary.path) { return }
        try Paths.prepare()
        let (archive, response) = try await URLSession.shared.download(from: downloadURL)
        defer { try? FileManager.default.removeItem(at: archive) }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw ServiceError.failed("Couldn't download Cloudflare's tunnel program.")
        }
        let untar = try await Command.run(URL(fileURLWithPath: "/usr/bin/tar"), ["-xzf", archive.path, "-C", Paths.tools.path])
        guard untar.status == 0, FileManager.default.isExecutableFile(atPath: binary.path) else {
            throw ServiceError.failed("Couldn't unpack Cloudflare's tunnel program: \(untar.output.suffix(200))")
        }
    }

    /// Picks the https://….trycloudflare.com address out of cloudflared's log.
    static func quickTunnelURL(in line: String) -> String? {
        guard let range = line.range(of: #"https://[a-z0-9-]+\.trycloudflare\.com"#, options: .regularExpression)
        else { return nil }
        return String(line[range])
    }
}

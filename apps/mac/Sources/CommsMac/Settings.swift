import Foundation
import Security

/// Everything the app remembers between launches. Stored as JSON, mode 0600,
/// in Application Support. Secrets here are local-only: they protect the
/// database and queue from other users on the same Mac.
struct AppSettings: Codable, Equatable {
    var setupComplete = false

    /// Port Comms serves on. Teammates on the same network use
    /// http://<this-mac>.local:<port>.
    var port = 3000
    /// Unusual ports so the bundled datastores never collide with a Postgres
    /// or Redis someone already runs on this Mac.
    var postgresPort = 54329
    var valkeyPort = 63799

    var postgresPassword = AppSettings.randomSecret()
    var valkeyPassword = AppSettings.randomSecret()

    var keepAwake = true

    /// Typed by hand when the app can't read BlueBubbles' own settings.
    var blueBubblesPasswordOverride: String?
    var blueBubblesPortOverride: Int?

    var remoteAccess = RemoteAccess.off
    /// Named Cloudflare tunnel (permanent address on the user's own domain).
    var tunnelToken: String?
    var tunnelHostname: String?

    /// The Comms for Mac version that last started successfully. A different
    /// version starting means an update: back up the database first.
    var lastRunVersion: String?

    enum RemoteAccess: String, Codable {
        case off
        /// A free, temporary https://….trycloudflare.com address.
        case quick
        /// A Cloudflare tunnel token plus the hostname it serves.
        case named
    }

    static func randomSecret() -> String {
        var bytes = [UInt8](repeating: 0, count: 24)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        // URL-safe so it can sit inside a connection string unescaped.
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func load() -> AppSettings {
        guard let data = try? Data(contentsOf: Paths.settings),
              let settings = try? JSONDecoder().decode(AppSettings.self, from: data)
        else { return AppSettings() }
        return settings
    }

    func save() {
        do {
            try Paths.prepare()
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try FileManager.default.writePrivate(try encoder.encode(self), to: Paths.settings)
        } catch {
            NSLog("Comms: could not save settings: \(error)")
        }
    }
}

extension AppSettings {
    // Tolerate settings files written by older versions: any missing key
    // falls back to its default instead of discarding the whole file (which
    // would lose the database password).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = AppSettings()
        setupComplete = try c.decodeIfPresent(Bool.self, forKey: .setupComplete) ?? d.setupComplete
        port = try c.decodeIfPresent(Int.self, forKey: .port) ?? d.port
        postgresPort = try c.decodeIfPresent(Int.self, forKey: .postgresPort) ?? d.postgresPort
        valkeyPort = try c.decodeIfPresent(Int.self, forKey: .valkeyPort) ?? d.valkeyPort
        postgresPassword = try c.decodeIfPresent(String.self, forKey: .postgresPassword) ?? d.postgresPassword
        valkeyPassword = try c.decodeIfPresent(String.self, forKey: .valkeyPassword) ?? d.valkeyPassword
        keepAwake = try c.decodeIfPresent(Bool.self, forKey: .keepAwake) ?? d.keepAwake
        blueBubblesPasswordOverride = try c.decodeIfPresent(String.self, forKey: .blueBubblesPasswordOverride)
        blueBubblesPortOverride = try c.decodeIfPresent(Int.self, forKey: .blueBubblesPortOverride)
        remoteAccess = try c.decodeIfPresent(RemoteAccess.self, forKey: .remoteAccess) ?? d.remoteAccess
        tunnelToken = try c.decodeIfPresent(String.self, forKey: .tunnelToken)
        tunnelHostname = try c.decodeIfPresent(String.self, forKey: .tunnelHostname)
    }
}

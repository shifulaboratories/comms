import AppKit
import Foundation

/// Runs the whole Comms server on this Mac: Postgres, Valkey (the queue), then
/// Comms itself, plus BlueBubbles detection and optional remote access.
@MainActor
final class AppModel: ObservableObject {
    enum Phase: Equatable {
        case idle
        case starting(String)
        case running
        case stopping
        case failed(String)
    }

    @Published var settings: AppSettings {
        didSet { if settings != oldValue { settings.save() } }
    }
    @Published private(set) var phase: Phase = .idle
    @Published private(set) var blueBubbles: BlueBubbles.Status = .notInstalled
    @Published private(set) var blueBubblesProgress: String?
    @Published var blueBubblesError: String?
    @Published private(set) var tunnelURL: String?
    @Published private(set) var tunnelError: String?
    @Published private(set) var restartsAfterPowerFailure = false
    @Published private(set) var opensAtLogin = MacSystem.opensAtLogin

    let postgres = Service(id: "postgres", name: "Database")
    let valkey = Service(id: "valkey", name: "Message queue")
    let comms = Service(id: "comms", name: "Comms")
    let tunnel = Service(id: "tunnel", name: "Remote access")
    var coreServices: [Service] { [postgres, valkey, comms] }

    private let bonjour = Bonjour()
    private var tunnelConnected = false
    private var watchTask: Task<Void, Never>?

    init() {
        settings = AppSettings.load()
        configureServices()
        watchBlueBubbles()
        Task { restartsAfterPowerFailure = await MacSystem.restartsAfterPowerFailure() }
    }

    // MARK: Addresses

    var localURL: URL { URL(string: "http://localhost:\(settings.port)")! }

    /// What teammates on the same network type in.
    var teamURL: String {
        "http://\(MacSystem.localHostName ?? "localhost"):\(settings.port)"
    }

    var isRunning: Bool { phase == .running }

    /// Ready to paste into Slack or an email: download links and the team link.
    var inviteMessage: String {
        Invite.message(teamURL: teamURL, remoteURL: tunnelURL)
    }

    func openComms(path: String = "") {
        NSWorkspace.shared.open(localURL.appendingPathComponent(path))
    }

    // MARK: Start / stop

    func startServer() async {
        switch phase {
        case .starting, .running, .stopping: return
        default: break
        }
        phase = .starting("Getting ready…")
        do {
            guard Paths.hasBundledServer else { throw ServiceError.missing("the built-in server") }
            try Paths.prepare()

            // A previous run that crashed may have left programs behind.
            for service in coreServices + [tunnel] { await service.stopLeftover() }
            let port = Probe.freePort(from: settings.port)
            if port != settings.port { settings.port = port }

            phase = .starting("Preparing the database…")
            let hadDatabase = FileManager.default.fileExists(
                atPath: Paths.postgresData.appendingPathComponent("PG_VERSION").path
            )
            try await ensureDatabaseCluster()
            try await DatabaseUpgrade.checkPostgresVersion()
            // First start after an update: copy the database before it changes.
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
            if hadDatabase, settings.lastRunVersion != version {
                phase = .starting("Backing up before the update…")
                try await DatabaseUpgrade.snapshot(label: settings.lastRunVersion ?? "before-\(version)")
            }
            try await postgres.start()

            phase = .starting("Starting the message queue…")
            try await valkey.start()

            phase = .starting("Updating the database…")
            try await migrate()
            if settings.lastRunVersion != version { settings.lastRunVersion = version }

            phase = .starting("Starting Comms…")
            try await comms.start()

            MacSystem.keepAwake(settings.keepAwake)
            bonjour.publish(port: settings.port)
            phase = .running
            if settings.remoteAccess != .off { await startTunnel() }
        } catch {
            phase = .failed(error.localizedDescription)
            // Leave nothing half-running.
            for service in coreServices.reversed() { await service.stop() }
        }
    }

    func stopServer() async {
        phase = .stopping
        bonjour.stop()
        await tunnel.stop()
        for service in coreServices.reversed() { await service.stop() }
        MacSystem.keepAwake(false)
        phase = .idle
    }

    func restartServer() async {
        await stopServer()
        await startServer()
    }

    // MARK: Services

    private var commsEnvironment: [String: String] {
        var env: [String: String] = [
            "NODE_ENV": "production",
            // Cap the JavaScript heap. Without it, V8 sizes the heap from the
            // Mac's RAM and lets it sit at ~500 MB after a burst of traffic,
            // although only ~70 MB is live (measured: same heap snapshot size
            // before and after 25k requests, so this is not a leak). At 384 MB
            // the web process stays around 255 MB under the same load with no
            // loss of throughput. The worker inherits it too.
            "NODE_OPTIONS": "--max-old-space-size=384",
            "DATABASE_URL": "postgresql://comms:\(settings.postgresPassword)@127.0.0.1:\(settings.postgresPort)/comms",
            "REDIS_URL": "redis://:\(settings.valkeyPassword)@127.0.0.1:\(settings.valkeyPort)",
            "PORT": "\(settings.port)",
            "BIND_HOST": "0.0.0.0",
            // One process runs the web app and the background worker.
            "COMMS_WORKER": "embedded",
            // One-click connect for BlueBubbles on this Mac.
            "COMMS_LOCAL_BLUEBUBBLES_FILE": Paths.localBlueBubbles.path,
            // BlueBubbles is on this Mac: keep its webhooks off the internet.
            "WEBHOOK_BASE_URL": "http://localhost:\(settings.port)",
            // Photos and files stay on this Mac: no S3 bucket to set up or pay for.
            "STORAGE_DIR": Paths.files.path,
            // Invite links made by an admin on this Mac (at localhost) point here instead.
            "COMMS_LAN_URL": teamURL,
            "NEXT_TELEMETRY_DISABLED": "1",
            // How the admin panel explains updating, and the version it reports.
            "COMMS_INSTALL": "mac",
            "COMMS_VERSION": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "HOME": NSHomeDirectory(),
            "PATH": "\(Paths.node.deletingLastPathComponent().path):/usr/bin:/bin:/usr/sbin:/sbin",
            "LANG": "en_US.UTF-8",
        ]
        // With a permanent address, links in emails and invites should use it.
        if settings.remoteAccess == .named, let host = settings.tunnelHostname?.trimmingCharacters(in: .whitespaces), !host.isEmpty {
            env["APP_URL"] = "https://\(host)"
        }
        return env
    }

    private var postgresEnvironment: [String: String] {
        ["PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "LC_ALL": "C"]
    }

    private func configureServices() {
        postgres.stopSignal = SIGINT
        postgres.readyTimeout = 60
        postgres.makeLaunch = { [unowned self] in
            Launch(
                executable: Paths.postgresBin.appendingPathComponent("postgres"),
                arguments: ["-D", Paths.postgresData.path, "-p", "\(settings.postgresPort)"],
                environment: postgresEnvironment
            )
        }
        postgres.isReady = { [unowned self] in Probe.isListening(port: settings.postgresPort) }

        valkey.makeLaunch = { [unowned self] in
            Launch(
                executable: Paths.valkey,
                arguments: [
                    "--port", "\(settings.valkeyPort)",
                    "--bind", "127.0.0.1",
                    "--requirepass", settings.valkeyPassword,
                    "--dir", Paths.valkeyData.path,
                    "--appendonly", "yes",
                    "--daemonize", "no",
                    "--protected-mode", "yes",
                ],
                environment: ["PATH": "/usr/bin:/bin"]
            )
        }
        valkey.isReady = { [unowned self] in Probe.isListening(port: settings.valkeyPort) }

        comms.readyTimeout = 180
        comms.makeLaunch = { [unowned self] in
            let web = Paths.server.appendingPathComponent("apps/web", isDirectory: true)
            return Launch(
                executable: Paths.node,
                arguments: [
                    web.appendingPathComponent("node_modules/next/dist/bin/next").path,
                    "start", "-p", "\(settings.port)", "-H", "0.0.0.0",
                ],
                environment: commsEnvironment,
                directory: web
            )
        }
        comms.isReady = { [unowned self] in
            await Probe.httpOK(URL(string: "http://127.0.0.1:\(settings.port)/api/health")!)
        }

        tunnel.readyTimeout = 45
        tunnel.isReady = { [unowned self] in
            settings.remoteAccess == .quick ? tunnelURL != nil : tunnelConnected
        }
        tunnel.onOutputLine = { [unowned self] line in
            if let url = Cloudflared.quickTunnelURL(in: line) { tunnelURL = url }
            if line.contains("Registered tunnel connection") { tunnelConnected = true }
        }
        tunnel.makeLaunch = { [unowned self] in
            var env = ["PATH": "/usr/bin:/bin", "HOME": NSHomeDirectory()]
            var args = ["tunnel", "--no-autoupdate"]
            switch settings.remoteAccess {
            case .named:
                env["TUNNEL_TOKEN"] = settings.tunnelToken ?? ""
                args.append("run")
            default:
                args += ["--url", "http://localhost:\(settings.port)"]
            }
            return Launch(executable: Cloudflared.binary, arguments: args, environment: env)
        }
    }

    /// First run: create the database files, a password-protected `comms`
    /// user, and the `comms` database. Later runs: nothing.
    private func ensureDatabaseCluster() async throws {
        let fm = FileManager.default
        let data = Paths.postgresData
        if fm.fileExists(atPath: data.appendingPathComponent("PG_VERSION").path) { return }
        try? fm.removeItem(at: data) // a half-finished earlier attempt

        let log = Paths.logs.appendingPathComponent("postgres-setup.log")
        let passwordFile = Paths.run.appendingPathComponent("initdb-password")
        try fm.writePrivate(Data(settings.postgresPassword.utf8), to: passwordFile)
        defer { try? fm.removeItem(at: passwordFile) }

        let initdb = try await Command.run(
            Paths.postgresBin.appendingPathComponent("initdb"),
            ["-D", data.path, "-U", "comms", "--auth=scram-sha-256", "--pwfile=\(passwordFile.path)",
             "-E", "UTF8", "--no-locale"],
            environment: postgresEnvironment,
            logTo: log
        )
        guard initdb.status == 0 else {
            try? fm.removeItem(at: data)
            throw ServiceError.failed("Couldn't create the database: \(initdb.output.suffix(400))")
        }

        // Only this Mac can reach it, over TCP; no socket files to go stale.
        let conf = data.appendingPathComponent("postgresql.conf")
        let extra = """

        # Added by the Comms Mac app
        listen_addresses = '127.0.0.1'
        unix_socket_directories = ''
        max_connections = 60

        """
        let handle = try FileHandle(forWritingTo: conf)
        handle.seekToEndOfFile()
        handle.write(Data(extra.utf8))
        try handle.close()

        // Create the database in single-user mode: no server or client needed.
        let create = try await Command.run(
            Paths.postgresBin.appendingPathComponent("postgres"),
            ["--single", "-D", data.path, "postgres"],
            environment: postgresEnvironment,
            input: "CREATE DATABASE comms;\n",
            logTo: log
        )
        guard create.status == 0 else {
            try? fm.removeItem(at: data)
            throw ServiceError.failed("Couldn't create the Comms database: \(create.output.suffix(400))")
        }
    }

    /// Apply database migrations. Postgres can accept connections a moment
    /// before it's ready for them, so retry briefly.
    private func migrate() async throws {
        let log = Paths.logs.appendingPathComponent("migrate.log")
        var last = ""
        for attempt in 1...5 {
            let result = try await Command.run(
                Paths.node,
                [Paths.server.appendingPathComponent("packages/db/dist/migrate.js").path],
                environment: commsEnvironment,
                directory: Paths.server,
                logTo: log
            )
            if result.status == 0 { return }
            // A real failure (rolled back) or a database from a newer Comms:
            // retrying won't change the answer, and the migrator says why.
            if result.status == DatabaseUpgrade.MigrateExit.failedAndRolledBack.rawValue
                || result.status == DatabaseUpgrade.MigrateExit.databaseIsNewer.rawValue {
                let reason = result.output
                    .split(separator: "\n")
                    .last(where: { $0.contains("[migrate]") })
                    .map { String($0).replacingOccurrences(of: "[migrate] ", with: "") }
                throw ServiceError.failed(reason ?? "Couldn't update the database: \(result.output.suffix(400))")
            }
            last = result.output
            try? await Task.sleep(nanoseconds: UInt64(attempt) * 1_500_000_000)
        }
        throw ServiceError.failed("Couldn't update the database: \(last.suffix(400))")
    }

    // MARK: Remote access

    func setRemoteAccess(_ mode: AppSettings.RemoteAccess, token: String? = nil, hostname: String? = nil) async {
        let oldAppURL = commsEnvironment["APP_URL"]
        settings.remoteAccess = mode
        if mode == .named {
            settings.tunnelToken = token?.trimmingCharacters(in: .whitespacesAndNewlines)
            settings.tunnelHostname = hostname?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "https://", with: "")
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        }
        await tunnel.stop()
        tunnelURL = nil
        tunnelError = nil
        guard isRunning else { return }
        // The public address changed: Comms needs to know for links it sends.
        if commsEnvironment["APP_URL"] != oldAppURL {
            try? await comms.restart()
        }
        if mode != .off { await startTunnel() }
    }

    private func startTunnel() async {
        tunnelError = nil
        tunnelURL = nil
        tunnelConnected = false
        if settings.remoteAccess == .named, (settings.tunnelToken ?? "").isEmpty {
            tunnelError = "Paste your Cloudflare tunnel token first."
            return
        }
        do {
            try await Cloudflared.ensureInstalled()
            try await tunnel.start()
            if settings.remoteAccess == .named, let host = settings.tunnelHostname, !host.isEmpty {
                tunnelURL = "https://\(host)"
            }
        } catch {
            tunnelError = error.localizedDescription
        }
    }

    // MARK: BlueBubbles

    func refreshBlueBubbles() async {
        let status = await BlueBubbles.status(
            passwordOverride: settings.blueBubblesPasswordOverride,
            portOverride: settings.blueBubblesPortOverride
        )
        if status != blueBubbles {
            blueBubbles = status
            BlueBubbles.publish(status)
        }
    }

    private func watchBlueBubbles() {
        watchTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.refreshBlueBubbles()
                // Check often while setting up, rarely once it works.
                let seconds: UInt64 = self.blueBubbles.isReady ? 30 : 3
                try? await Task.sleep(nanoseconds: seconds * 1_000_000_000)
            }
        }
    }

    func installBlueBubbles() async {
        blueBubblesError = nil
        do {
            _ = try await BlueBubbles.install { [weak self] message in self?.blueBubblesProgress = message }
            blueBubblesProgress = nil
            BlueBubbles.open()
        } catch {
            blueBubblesProgress = nil
            blueBubblesError = error.localizedDescription
        }
        await refreshBlueBubbles()
    }

    func useBlueBubblesPassword(_ password: String) async {
        let trimmed = password.trimmingCharacters(in: .whitespacesAndNewlines)
        settings.blueBubblesPasswordOverride = trimmed.isEmpty ? nil : trimmed
        await refreshBlueBubbles()
        if case .needsPassword = blueBubbles, !trimmed.isEmpty {
            blueBubblesError = "BlueBubbles didn't accept that password."
        } else {
            blueBubblesError = nil
        }
    }

    // MARK: Mac settings

    func setOpensAtLogin(_ on: Bool) {
        do { try MacSystem.setOpensAtLogin(on) } catch { NSLog("Comms: login item: \(error)") }
        opensAtLogin = MacSystem.opensAtLogin
    }

    func setKeepAwake(_ on: Bool) {
        settings.keepAwake = on
        MacSystem.keepAwake(on && isRunning)
    }

    func enableRestartAfterPowerFailure() async -> String? {
        let error = MacSystem.enableRestartAfterPowerFailure()
        restartsAfterPowerFailure = await MacSystem.restartsAfterPowerFailure()
        return error
    }

    func finishSetup() {
        settings.setupComplete = true
    }
}

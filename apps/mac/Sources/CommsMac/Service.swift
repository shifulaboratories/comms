import Darwin
import Foundation

/// How to launch one background program.
struct Launch {
    var executable: URL
    var arguments: [String] = []
    var environment: [String: String] = [:]
    var directory: URL?
}

/// One supervised background program (Postgres, Valkey, Comms, the tunnel).
///
/// - Output goes to ~/Library/Logs/Comms/<id>.log.
/// - If it exits while it should be running, it restarts with backoff
///   (1s doubling to 60s; reset after a minute of healthy uptime).
/// - A pid file lets the next launch clean up after a crash of this app, so
///   a leftover Postgres never holds the data directory hostage.
@MainActor
final class Service: ObservableObject, Identifiable {
    enum State: Equatable {
        case stopped
        case starting
        case running
        case failed(String)

        var isUp: Bool { self == .running }
    }

    let id: String
    let name: String
    @Published private(set) var state: State = .stopped

    /// Built fresh on every (re)start, so settings changes take effect.
    var makeLaunch: () throws -> Launch = { throw ServiceError.notConfigured }
    /// Polled after launch until it returns true.
    var isReady: () async -> Bool = { true }
    var readyTimeout: TimeInterval = 60
    /// Postgres wants SIGINT ("fast shutdown"); everything else SIGTERM.
    var stopSignal: Int32 = SIGTERM
    /// Called with each line of output (for the tunnel's address).
    var onOutputLine: ((String) -> Void)?

    private var process: Process?
    private var wantRunning = false
    private var backoff: TimeInterval = 1
    private var startedAt = Date()
    private var restartTask: Task<Void, Never>?
    private var generation = 0

    init(id: String, name: String) {
        self.id = id
        self.name = name
    }

    var logFile: URL { Paths.logs.appendingPathComponent("\(id).log") }
    private var pidFile: URL { Paths.run.appendingPathComponent("\(id).pid") }

    /// Launch and wait until ready. Throws if it never becomes ready.
    func start() async throws {
        if state == .running, process?.isRunning == true { return }
        wantRunning = true
        restartTask?.cancel()
        try await launchAndWait()
        backoff = 1
    }

    func stop() async {
        wantRunning = false
        restartTask?.cancel()
        generation += 1
        if let process, process.isRunning {
            let pid = process.processIdentifier
            kill(pid, stopSignal)
            if !(await Service.waitForExit(pid: pid, timeout: 15)) {
                kill(pid, SIGKILL)
                _ = await Service.waitForExit(pid: pid, timeout: 3)
            }
        }
        process = nil
        try? FileManager.default.removeItem(at: pidFile)
        state = .stopped
    }

    /// Stop a copy of this program left running by an earlier run of the app.
    func stopLeftover() async {
        guard process == nil, let launch = try? makeLaunch() else { return }
        await killLeftover(executable: launch.executable)
    }

    func restart() async throws {
        await stop()
        try await start()
    }

    // MARK: - Internals

    private func launchAndWait() async throws {
        state = .starting
        let launch: Launch
        do {
            launch = try makeLaunch()
        } catch {
            state = .failed(error.localizedDescription)
            throw error
        }
        await killLeftover(executable: launch.executable)

        let proc = Process()
        proc.executableURL = launch.executable
        proc.arguments = launch.arguments
        proc.environment = launch.environment
        if let dir = launch.directory { proc.currentDirectoryURL = dir }
        proc.standardInput = FileHandle.nullDevice

        let log = try Service.openLog(logFile)
        log.write("\n=== \(Date()) starting \(name) ===\n".data(using: .utf8)!)
        if let onOutputLine {
            // Tee through a pipe so we can watch for lines as they arrive.
            let pipe = Pipe()
            let buffer = LockedData()
            pipe.fileHandleForReading.readabilityHandler = { handle in
                let chunk = handle.availableData
                guard !chunk.isEmpty else {
                    handle.readabilityHandler = nil
                    return
                }
                log.write(chunk)
                for line in buffer.appendAndTakeLines(chunk) {
                    Task { @MainActor in onOutputLine(line) }
                }
            }
            proc.standardOutput = pipe
            proc.standardError = pipe
        } else {
            proc.standardOutput = log
            proc.standardError = log
        }

        generation += 1
        let gen = generation
        proc.terminationHandler = { [weak self] p in
            let status = p.terminationStatus
            Task { @MainActor in self?.exited(generation: gen, status: status) }
        }

        do {
            try proc.run()
        } catch {
            state = .failed("Couldn't start \(name): \(error.localizedDescription)")
            throw error
        }
        process = proc
        startedAt = Date()
        try? FileManager.default.writePrivate(Data("\(proc.processIdentifier)".utf8), to: pidFile)

        let deadline = Date().addingTimeInterval(readyTimeout)
        while Date() < deadline {
            if gen != generation || !proc.isRunning { break }
            if await isReady() {
                state = .running
                return
            }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        let reason = proc.isRunning
            ? "\(name) didn't become ready in \(Int(readyTimeout))s."
            : "\(name) stopped during startup (exit \(proc.terminationStatus))."
        if proc.isRunning { proc.terminate() }
        state = .failed(reason + " See \(logFile.lastPathComponent) in Logs.")
        throw ServiceError.failed(reason)
    }

    private func exited(generation gen: Int, status: Int32) {
        guard gen == generation else { return } // an old process we already replaced
        process = nil
        try? FileManager.default.removeItem(at: pidFile)
        guard wantRunning, state == .running else { return }

        if Date().timeIntervalSince(startedAt) > 60 { backoff = 1 }
        let first = nextBackoff()
        state = .failed("\(name) stopped (exit \(status)). Restarting in \(Int(first))s…")
        restartTask = Task { [weak self] in
            var delay = first
            while true {
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
                guard let self, !Task.isCancelled, self.wantRunning else { return }
                do {
                    try await self.launchAndWait()
                    return
                } catch {
                    delay = self.nextBackoff()
                    self.state = .failed("\(self.name) won't start. Trying again in \(Int(delay))s…")
                }
            }
        }
    }

    private func nextBackoff() -> TimeInterval {
        let delay = backoff
        backoff = min(backoff * 2, 60)
        return delay
    }

    /// If a previous run of the app died without stopping this service, stop
    /// that leftover process now. Only kills a process running the same
    /// program, so a recycled pid is never touched.
    private func killLeftover(executable: URL) async {
        guard let text = try? String(contentsOf: pidFile, encoding: .utf8),
              let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)),
              pid > 0,
              let path = Service.executablePath(of: pid),
              URL(fileURLWithPath: path).lastPathComponent == executable.lastPathComponent
        else { return }
        kill(pid, stopSignal)
        if !(await Service.waitForExit(pid: pid, timeout: 15)) { kill(pid, SIGKILL) }
        try? FileManager.default.removeItem(at: pidFile)
    }

    nonisolated static func executablePath(of pid: pid_t) -> String? {
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        let length = proc_pidpath(pid, &buffer, UInt32(buffer.count))
        return length > 0 ? String(cString: buffer) : nil
    }

    nonisolated static func isAlive(_ pid: pid_t) -> Bool {
        kill(pid, 0) == 0 || errno == EPERM
    }

    nonisolated static func waitForExit(pid: pid_t, timeout: TimeInterval) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if !isAlive(pid) { return true }
            try? await Task.sleep(nanoseconds: 200_000_000)
        }
        return !isAlive(pid)
    }

    /// Append-only log handle; rolls the file over at 10 MB.
    nonisolated static func openLog(_ url: URL) throws -> FileHandle {
        let fm = FileManager.default
        try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let size = (try? fm.attributesOfItem(atPath: url.path))?[.size] as? UInt64, size > 10_000_000 {
            let old = url.appendingPathExtension("1")
            try? fm.removeItem(at: old)
            try? fm.moveItem(at: url, to: old)
        }
        if !fm.fileExists(atPath: url.path) { fm.createFile(atPath: url.path, contents: nil) }
        let handle = try FileHandle(forWritingTo: url)
        handle.seekToEndOfFile()
        return handle
    }
}

enum ServiceError: LocalizedError {
    case notConfigured
    case failed(String)
    case missing(String)

    var errorDescription: String? {
        switch self {
        case .notConfigured: return "Service is not configured."
        case .failed(let message): return message
        case .missing(let what): return "This copy of Comms is incomplete: \(what) is missing. Download it again."
        }
    }
}

// MARK: - Running one-off commands

enum Command {
    struct Result {
        var status: Int32
        var output: String
    }

    /// Run a program to completion off the main thread, capturing its output.
    static func run(
        _ executable: URL,
        _ arguments: [String] = [],
        environment: [String: String]? = nil,
        directory: URL? = nil,
        input: String? = nil,
        logTo log: URL? = nil
    ) async throws -> Result {
        try await withCheckedThrowingContinuation { continuation in
            let proc = Process()
            proc.executableURL = executable
            proc.arguments = arguments
            if let environment { proc.environment = environment }
            if let directory { proc.currentDirectoryURL = directory }
            let out = Pipe()
            proc.standardOutput = out
            proc.standardError = out
            let stdin = Pipe()
            proc.standardInput = input == nil ? FileHandle.nullDevice : stdin

            let collected = LockedData()
            out.fileHandleForReading.readabilityHandler = { handle in
                let chunk = handle.availableData
                if chunk.isEmpty {
                    handle.readabilityHandler = nil
                } else {
                    collected.append(chunk)
                }
            }
            proc.terminationHandler = { p in
                out.fileHandleForReading.readabilityHandler = nil
                let rest = out.fileHandleForReading.readDataToEndOfFile()
                collected.append(rest)
                let all = collected.data
                if let log, let handle = try? Service.openLog(log) {
                    handle.write(all)
                    try? handle.close()
                }
                continuation.resume(returning: Result(
                    status: p.terminationStatus,
                    output: String(decoding: all, as: UTF8.self)
                ))
            }
            do {
                try proc.run()
                if let input {
                    stdin.fileHandleForWriting.write(Data(input.utf8))
                    try? stdin.fileHandleForWriting.close()
                }
            } catch {
                continuation.resume(throwing: error)
            }
        }
    }
}

// MARK: - Readiness probes

enum Probe {
    /// True when something accepts TCP connections on 127.0.0.1:port.
    static func isListening(port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(UInt16(truncatingIfNeeded: port).bigEndian)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }

    /// The first port from `preferred` up that nothing is listening on.
    static func freePort(from preferred: Int, attempts: Int = 20) -> Int {
        for port in preferred..<(preferred + attempts) where !isListening(port: port) {
            return port
        }
        return preferred
    }

    static func httpOK(_ url: URL, timeout: TimeInterval = 3) async -> Bool {
        var request = URLRequest(url: url)
        request.timeoutInterval = timeout
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (_, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse
        else { return false }
        return (200..<300).contains(http.statusCode)
    }
}

/// Bytes shared between a pipe's reader thread and whoever reads them.
final class LockedData: @unchecked Sendable {
    private let lock = NSLock()
    private var storage = Data()

    var data: Data {
        lock.lock(); defer { lock.unlock() }
        return storage
    }

    func append(_ chunk: Data) {
        lock.lock(); defer { lock.unlock() }
        storage.append(chunk)
    }

    /// Append, then remove and return every complete line.
    func appendAndTakeLines(_ chunk: Data) -> [String] {
        lock.lock(); defer { lock.unlock() }
        storage.append(chunk)
        var lines: [String] = []
        while let nl = storage.firstIndex(of: 0x0A) {
            lines.append(String(decoding: storage[storage.startIndex..<nl], as: UTF8.self))
            storage.removeSubrange(storage.startIndex...nl)
        }
        return lines
    }
}

import Foundation

/// Keeping the database safe when Comms for Mac is updated, including an
/// update that skips several versions.
///
/// - The first start of a new version copies the database folder to
///   Application Support/Comms/backups before anything touches it. Postgres is
///   stopped at that point, so the copy is consistent, and on APFS it is a
///   clone: instant, and it takes no space until the two differ. The last
///   three are kept.
/// - The migrator then runs every pending migration in one transaction
///   (packages/db/src/upgrade.ts), so a failed upgrade leaves the database as
///   it was, and Comms says why instead of retrying.
/// - A database made by a different major Postgres than the one bundled is
///   refused with an explanation rather than handed to a server that can't read it.
enum DatabaseUpgrade {
    static var backups: URL { Paths.support.appendingPathComponent("backups", isDirectory: true) }

    /// Copy the stopped database folder. Returns where it went.
    @discardableResult
    static func snapshot(label: String, keep: Int = 3) async throws -> URL {
        let fm = FileManager.default
        try fm.createDirectory(at: backups, withIntermediateDirectories: true)
        let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "-")
        let safeLabel = label.replacingOccurrences(of: "/", with: "-")
        let destination = backups.appendingPathComponent("postgres-\(safeLabel)-\(stamp)", isDirectory: true)
        let cp = URL(fileURLWithPath: "/bin/cp")
        // -c clones on APFS; fall back to a plain copy on other disks.
        var result = try await Command.run(cp, ["-cRp", Paths.postgresData.path, destination.path])
        if result.status != 0 {
            try? fm.removeItem(at: destination)
            result = try await Command.run(cp, ["-Rp", Paths.postgresData.path, destination.path])
        }
        guard result.status == 0 else {
            try? fm.removeItem(at: destination)
            throw ServiceError.failed(
                "Couldn't back up the database before updating, so nothing was changed: \(result.output.suffix(300))"
            )
        }
        prune(keep: keep)
        return destination
    }

    private static func prune(keep: Int) {
        let fm = FileManager.default
        guard let items = try? fm.contentsOfDirectory(
            at: backups, includingPropertiesForKeys: [.creationDateKey], options: [.skipsHiddenFiles]
        ) else { return }
        let snapshots = items
            .filter { $0.lastPathComponent.hasPrefix("postgres-") }
            .sorted {
                let a = (try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
                let b = (try? $1.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
                return a > b
            }
        for old in snapshots.dropFirst(max(1, keep)) { try? fm.removeItem(at: old) }
    }

    /// The major version in the database folder's PG_VERSION, e.g. 17.
    static func dataMajorVersion() -> Int? {
        let file = Paths.postgresData.appendingPathComponent("PG_VERSION")
        guard let text = try? String(contentsOf: file, encoding: .utf8) else { return nil }
        return Int(text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ".").first ?? "")
    }

    /// The bundled server's major version, from `postgres --version`.
    static func bundledMajorVersion() async -> Int? {
        guard let result = try? await Command.run(
            Paths.postgresBin.appendingPathComponent("postgres"), ["--version"]
        ), result.status == 0 else { return nil }
        // "postgres (PostgreSQL) 17.6"
        guard let number = result.output.split(separator: " ").last else { return nil }
        return Int(number.split(separator: ".").first ?? "")
    }

    /// Stop with a clear reason if the bundled Postgres can't open this database.
    static func checkPostgresVersion() async throws {
        guard let data = dataMajorVersion(), let bundled = await bundledMajorVersion(), data != bundled else { return }
        if data > bundled {
            throw ServiceError.failed(
                "This Mac's Comms database was made by a newer version of Comms (Postgres \(data)). Install the latest Comms for Mac to open it."
            )
        }
        throw ServiceError.failed(
            "This version of Comms uses Postgres \(bundled), but the database is from Postgres \(data). Your data is untouched. Reinstall the previous Comms (kept in Application Support/Comms/previous) and see the release notes for how to move the database across."
        )
    }

    /// Exit codes from packages/db/dist/migrate.js.
    enum MigrateExit: Int32 {
        case ok = 0
        case failedAndRolledBack = 1
        case databaseIsNewer = 3
    }
}

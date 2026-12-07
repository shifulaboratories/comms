import AppKit
import SwiftUI

/// The panel that drops down from the menu bar icon.
struct MenuContent: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                StatusDot(color: statusColor)
                Text(statusText).font(.headline)
                Spacer()
            }

            VStack(alignment: .leading, spacing: 6) {
                ServiceRow(service: model.postgres)
                ServiceRow(service: model.valkey)
                ServiceRow(service: model.comms)
                BlueBubblesRow(status: model.blueBubbles)
                if model.settings.remoteAccess != .off {
                    ServiceRow(service: model.tunnel)
                }
            }
            .font(.callout)

            if case .failed(let message) = model.phase {
                Text(message).font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
            }

            UpdateBanner()

            Divider()

            if model.isRunning {
                Button("Open Comms") { model.openComms() }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut("o")
                LinkRow(label: "Team link", value: model.teamURL)
                if let url = model.tunnelURL {
                    LinkRow(label: "Anywhere", value: url)
                }
            }

            HStack {
                switch model.phase {
                case .running:
                    Button("Restart") { Task { await model.restartServer() } }
                    Button("Stop") { Task { await model.stopServer() } }
                case .idle, .failed:
                    Button("Start Comms") { Task { await model.startServer() } }
                        .disabled(!model.settings.setupComplete)
                default:
                    ProgressView().controlSize(.small)
                }
                Spacer()
            }

            Divider()

            VStack(alignment: .leading, spacing: 4) {
                if !model.settings.setupComplete || !model.blueBubbles.isReady {
                    MenuLink("Finish setup…") { NSApp.commsDelegate?.showSetup() }
                }
                if model.isRunning {
                    MenuLink("Copy invite for teammates") { Invite.copy(model.inviteMessage) }
                }
                MenuLink("Settings…") { NSApp.commsDelegate?.showSettings() }
                MenuLink("Show logs") { NSWorkspace.shared.open(Paths.logs) }
                MenuLink("Quit Comms") { NSApp.terminate(nil) }
            }
        }
        .padding(14)
        .frame(width: 300)
    }

    private var statusColor: Color {
        switch model.phase {
        case .running: return model.blueBubbles.isReady ? .green : .orange
        case .failed: return .red
        case .starting, .stopping: return .yellow
        case .idle: return .gray
        }
    }

    private var statusText: String {
        switch model.phase {
        case .running: return model.blueBubbles.isReady ? "Comms is running" : "Running, waiting for BlueBubbles"
        case .starting(let step): return step
        case .stopping: return "Stopping…"
        case .failed: return "Comms isn't running"
        case .idle: return model.settings.setupComplete ? "Comms is stopped" : "Not set up yet"
        }
    }
}

struct StatusDot: View {
    var color: Color
    var body: some View {
        Circle().fill(color).frame(width: 9, height: 9)
    }
}

struct ServiceRow: View {
    @ObservedObject var service: Service

    var body: some View {
        HStack(spacing: 8) {
            StatusDot(color: color)
            Text(service.name)
            Spacer()
            Text(label).foregroundStyle(.secondary)
        }
        .help(helpText)
    }

    private var color: Color {
        switch service.state {
        case .running: return .green
        case .starting: return .yellow
        case .failed: return .red
        case .stopped: return .gray
        }
    }

    private var label: String {
        switch service.state {
        case .running: return "Running"
        case .starting: return "Starting"
        case .failed: return "Problem"
        case .stopped: return "Stopped"
        }
    }

    private var helpText: String {
        if case .failed(let message) = service.state { return message }
        return ""
    }
}

struct BlueBubblesRow: View {
    var status: BlueBubbles.Status

    var body: some View {
        HStack(spacing: 8) {
            StatusDot(color: status.isReady ? .green : .orange)
            Text("BlueBubbles")
            Spacer()
            Text(label).foregroundStyle(.secondary)
        }
    }

    private var label: String {
        switch status {
        case .ready: return "Ready"
        case .needsPassword: return "Needs password"
        case .notRunning: return "Not open"
        case .notInstalled: return "Not installed"
        }
    }
}

struct LinkRow: View {
    var label: String
    var value: String
    @State private var copied = false

    var body: some View {
        HStack(spacing: 6) {
            VStack(alignment: .leading, spacing: 1) {
                Text(label).font(.caption).foregroundStyle(.secondary)
                Text(value).font(.caption.monospaced()).lineLimit(1).truncationMode(.middle)
            }
            Spacer()
            Button(copied ? "Copied" : "Copy") {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(value, forType: .string)
                copied = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { copied = false }
            }
            .controlSize(.small)
        }
    }
}

struct MenuLink: View {
    var title: String
    var action: () -> Void

    init(_ title: String, action: @escaping () -> Void) {
        self.title = title
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Text(title).frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.plain)
        .padding(.vertical, 2)
    }
}

/// Shown in the menu only when there is something to say about updates.
struct UpdateBanner: View {
    @EnvironmentObject var updater: Updater

    var body: some View {
        switch updater.state {
        case .available(let release):
            VStack(alignment: .leading, spacing: 6) {
                Label("Comms \(release.version) is available", systemImage: "arrow.down.circle.fill")
                    .font(.callout.weight(.semibold))
                Text("Installing restarts Comms for about a minute. Your messages and settings stay.")
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button("Install and restart") { Task { await updater.install() } }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                    Button("What's new") { NSWorkspace.shared.open(release.notesURL) }
                        .controlSize(.small)
                }
            }
            .padding(10)
            .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
        case .downloading:
            HStack { ProgressView().controlSize(.small); Text("Downloading the update…").font(.callout) }
        case .installing:
            HStack { ProgressView().controlSize(.small); Text("Installing. Comms will restart…").font(.callout) }
        case .failed(let message):
            Text(message).font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
        default:
            EmptyView()
        }
    }
}

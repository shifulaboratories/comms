import AppKit
import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var model: AppModel

    @State private var mode: AppSettings.RemoteAccess = .off
    @State private var token = ""
    @State private var hostname = ""
    @State private var port = ""
    @State private var powerError: String?

    var body: some View {
        Form {
            Section("Reach Comms from anywhere") {
                Picker("Remote access", selection: $mode) {
                    Text("Off: this network only").tag(AppSettings.RemoteAccess.off)
                    Text("Quick link (free, changes on restart)").tag(AppSettings.RemoteAccess.quick)
                    Text("My own domain (Cloudflare tunnel)").tag(AppSettings.RemoteAccess.named)
                }
                .pickerStyle(.radioGroup)

                if mode == .quick {
                    Text("Gives you a free https:// address through Cloudflare. It changes each time Comms restarts, so use it to try things out, or to connect Claude or ChatGPT for a session.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if mode == .named {
                    Text("In the Cloudflare dashboard, create a tunnel, add a public hostname (like inbox.yourbusiness.com) pointing to http://localhost:\(model.settings.port), then paste the tunnel's token here.")
                        .font(.caption).foregroundStyle(.secondary)
                    TextField("Public hostname", text: $hostname, prompt: Text("inbox.yourbusiness.com"))
                    SecureField("Tunnel token", text: $token)
                }

                HStack {
                    Button("Apply") {
                        Task { await model.setRemoteAccess(mode, token: token, hostname: hostname) }
                    }
                    .disabled(!model.isRunning && mode != .off)
                    if let url = model.tunnelURL {
                        LinkRow(label: "Your address", value: url)
                    } else if model.tunnel.state == .starting {
                        ProgressView().controlSize(.small)
                    }
                }
                if let error = model.tunnelError {
                    Text(error).foregroundStyle(.red).font(.caption)
                }
            }

            Section("This Mac") {
                Toggle("Open Comms when this Mac starts", isOn: Binding(get: { model.opensAtLogin }, set: { model.setOpensAtLogin($0) }))
                Toggle("Keep this Mac awake while Comms runs", isOn: Binding(get: { model.settings.keepAwake }, set: { model.setKeepAwake($0) }))
                HStack {
                    Text("Turn back on after a power cut")
                    Spacer()
                    if model.restartsAfterPowerFailure {
                        Text("On").foregroundStyle(.secondary)
                    } else {
                        Button("Turn on") { Task { powerError = await model.enableRestartAfterPowerFailure() } }
                    }
                }
                if let powerError { Text(powerError).foregroundStyle(.red).font(.caption) }
            }

            UpdatesSection()

            Section("Advanced") {
                HStack {
                    TextField("Port", text: $port)
                        .frame(maxWidth: 160)
                    Button("Save and restart") {
                        if let value = Int(port), (1024...65535).contains(value) {
                            model.settings.port = value
                            Task { await model.restartServer() }
                        }
                    }
                    .disabled(Int(port) == model.settings.port)
                }
                HStack {
                    Button("Open data folder") { NSWorkspace.shared.open(Paths.support) }
                    Button("Show logs") { NSWorkspace.shared.open(Paths.logs) }
                    Button("Run setup again") { NSApp.commsDelegate?.showSetup() }
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 560, height: 600)
        .onAppear {
            mode = model.settings.remoteAccess
            token = model.settings.tunnelToken ?? ""
            hostname = model.settings.tunnelHostname ?? ""
            port = String(model.settings.port)
        }
    }
}

private struct UpdatesSection: View {
    @EnvironmentObject var updater: Updater

    var body: some View {
        Section("Updates") {
            Toggle(isOn: Binding(get: { updater.autoCheck }, set: { updater.autoCheck = $0 })) {
                SettingLabel(
                    "Check for updates automatically",
                    "Looks at GitHub a few times a day and tells you in the menu. Nothing installs until you click."
                )
            }
            HStack {
                Text("Version \(updater.currentVersion)").foregroundStyle(.secondary)
                Spacer()
                switch updater.state {
                case .checking:
                    ProgressView().controlSize(.small)
                case .upToDate:
                    Label("Up to date", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                case .available(let release):
                    Button("Install \(release.version)") { Task { await updater.install() } }
                        .buttonStyle(.borderedProminent)
                default:
                    EmptyView()
                }
                Button("Check now") { Task { await updater.check() } }
                    .disabled(updater.state == .checking || updater.state == .downloading || updater.state == .installing)
            }
            if case .failed(let message) = updater.state {
                Text(message).font(.caption).foregroundStyle(.red)
            }
        }
    }
}

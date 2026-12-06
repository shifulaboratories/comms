import AppKit
import SwiftUI

/// First-run setup: six short screens, written for someone who has never
/// opened Terminal. Each screen does the work itself where it can and only
/// asks the person for what macOS won't let an app do on their behalf.
struct SetupView: View {
    @EnvironmentObject var model: AppModel
    var close: () -> Void

    enum Step: Int, CaseIterable {
        case welcome, messages, blueBubbles, keepRunning, launch, team

        var title: String {
            switch self {
            case .welcome: return "Welcome"
            case .messages: return "iMessage"
            case .blueBubbles: return "BlueBubbles"
            case .keepRunning: return "Stay on"
            case .launch: return "Start"
            case .team: return "Your team"
            }
        }
    }

    @State private var step: Step = .welcome

    var body: some View {
        VStack(spacing: 0) {
            StepBar(current: step)
                .padding(.horizontal, 28)
                .padding(.top, 20)
                .padding(.bottom, 12)
            Divider()
            ScrollView {
                Group {
                    switch step {
                    case .welcome: WelcomeStep()
                    case .messages: MessagesStep()
                    case .blueBubbles: BlueBubblesStep()
                    case .keepRunning: KeepRunningStep()
                    case .launch: LaunchStep(close: close)
                    case .team: TeamStep()
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(28)
            }
            Divider()
            HStack {
                if step != .welcome {
                    Button("Back") { move(-1) }
                }
                Spacer()
                if step == .blueBubbles, !model.blueBubbles.isReady {
                    Button("Skip for now") { move(1) }
                        .help("You can connect BlueBubbles later from the menu bar.")
                }
                switch step {
                case .launch:
                    if model.isRunning {
                        Button("Continue") { move(1) }
                    }
                case .team:
                    Button("Done") { close() }
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                default:
                    Button(step == .welcome ? "Get started" : "Continue") { move(1) }
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                        .disabled(step == .blueBubbles && !model.blueBubbles.isReady)
                }
            }
            .padding(.horizontal, 28)
            .padding(.vertical, 14)
        }
        .frame(width: 660, height: 580)
    }

    private func move(_ delta: Int) {
        if let next = Step(rawValue: step.rawValue + delta) { step = next }
    }
}

private struct StepBar: View {
    var current: SetupView.Step

    var body: some View {
        HStack(spacing: 6) {
            ForEach(SetupView.Step.allCases, id: \.self) { step in
                VStack(spacing: 6) {
                    Capsule()
                        .fill(step.rawValue <= current.rawValue ? Color.accentColor : Color.secondary.opacity(0.25))
                        .frame(height: 4)
                    Text(step.title)
                        .font(.caption)
                        .foregroundStyle(step == current ? .primary : .secondary)
                }
            }
        }
    }
}

// MARK: - Steps

private struct WelcomeStep: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Image(systemName: "bubble.left.and.bubble.right.fill")
                .font(.system(size: 40))
                .foregroundStyle(Color.accentColor)
            Text("Turn this Mac into your team's iMessage inbox")
                .font(.title2.bold())
            Text("Comms runs right here, on this Mac. Your customers keep texting the number they already know, and your whole team answers from the browser.")
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 10) {
                Bullet("Everything stays on this Mac: no hosting bill, no servers to rent.")
                Bullet("About ten minutes. We'll do the technical parts for you.")
                Bullet("You'll need the Apple ID your team will share, and this Mac's password.")
            }
        }
    }
}

private struct MessagesStep: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Sign this Mac in to iMessage").font(.title2.bold())
            Text("Comms sends and receives through the Messages app on this Mac, using whichever Apple ID is signed in there. Use the number or email your customers already text.")
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 10) {
                Numbered(1, "Open Messages and sign in with the shared Apple ID.")
                Numbered(2, "In Messages → Settings → iMessage, tick the phone number or email you want to answer from.")
                Numbered(3, "Send yourself a test message to make sure it works.")
            }
            Button("Open Messages") { MacSystem.openMessages() }
            Note("Already signed in? Just continue.")
        }
    }
}

private struct BlueBubblesStep: View {
    @EnvironmentObject var model: AppModel
    @State private var password = ""
    @State private var showPassword = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Connect to iMessage with BlueBubbles").font(.title2.bold())
            Text("BlueBubbles is a free app that lets Comms read and send your iMessages. Comms installs it and connects to it for you.")
                .fixedSize(horizontal: false, vertical: true)

            switch model.blueBubbles {
            case .notInstalled:
                if let progress = model.blueBubblesProgress {
                    HStack { ProgressView().controlSize(.small); Text(progress) }
                } else {
                    Button("Install BlueBubbles") { Task { await model.installBlueBubbles() } }
                        .buttonStyle(.borderedProminent)
                }

            case .notRunning, .needsPassword:
                VStack(alignment: .leading, spacing: 10) {
                    Text("BlueBubbles is installed. Open it and follow its setup:").fontWeight(.medium)
                    Numbered(1, "Turn on Full Disk Access when it asks. macOS opens the right settings page; flip the switch next to BlueBubbles.")
                    Numbered(2, "Choose a server password. Anything works. Comms reads it for you.")
                    Numbered(3, "When it asks how to connect from outside, pick the simplest option (a LAN or local address is fine). Comms is on this same Mac.")
                    Numbered(4, "Click Start in BlueBubbles if it doesn't start by itself.")
                    HStack {
                        Button("Open BlueBubbles") { BlueBubbles.open() }
                        ProgressView().controlSize(.small)
                        Text("Waiting for BlueBubbles…").foregroundStyle(.secondary)
                    }
                }
                if case .needsPassword = model.blueBubbles {
                    passwordEntry
                } else {
                    DisclosureGroup("BlueBubbles is open but Comms can't see it", isExpanded: $showPassword) {
                        passwordEntry.padding(.top, 6)
                    }
                }

            case .ready(_, _, let version):
                Label("Connected to BlueBubbles\(version.map { " \($0)" } ?? "")", systemImage: "checkmark.circle.fill")
                    .foregroundStyle(.green)
                    .font(.headline)
                Text("Comms will hook it up to your inbox as soon as you create your account.")
                    .foregroundStyle(.secondary)
            }

            if let error = model.blueBubblesError {
                Text(error).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var passwordEntry: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Type the server password you chose in BlueBubbles:")
            HStack {
                SecureField("BlueBubbles password", text: $password)
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 260)
                    .onSubmit { Task { await model.useBlueBubblesPassword(password) } }
                Button("Use password") { Task { await model.useBlueBubblesPassword(password) } }
                    .disabled(password.isEmpty)
            }
        }
    }
}

private struct KeepRunningStep: View {
    @EnvironmentObject var model: AppModel
    @State private var powerError: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Keep Comms running").font(.title2.bold())
            Text("Messages only flow while this Mac is on. These keep it that way, even after a restart or a power cut.")
                .fixedSize(horizontal: false, vertical: true)

            Toggle(isOn: Binding(get: { model.opensAtLogin }, set: { model.setOpensAtLogin($0) })) {
                SettingLabel("Open Comms when this Mac starts", "Starts everything automatically after a restart.")
            }
            Toggle(isOn: Binding(get: { model.settings.keepAwake }, set: { model.setKeepAwake($0) })) {
                SettingLabel("Keep this Mac awake", "The screen can still turn off. The Mac itself won't sleep while Comms runs.")
            }
            HStack(alignment: .top) {
                SettingLabel("Turn back on after a power cut", "Needs your Mac password once.")
                Spacer()
                if model.restartsAfterPowerFailure {
                    Label("On", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                } else {
                    Button("Turn on") { Task { powerError = await model.enableRestartAfterPowerFailure() } }
                }
            }
            if let powerError { Text(powerError).foregroundStyle(.red).font(.caption) }
            HStack(alignment: .top) {
                SettingLabel("Log in automatically", "So Comms can start without anyone typing a password. Set it in Users & Groups → Automatically log in.")
                Spacer()
                Button("Open Users & Groups") { MacSystem.openUsersAndGroups() }
            }
        }
        .onAppear {
            // Recommended defaults, applied once.
            if !model.settings.setupComplete, !model.opensAtLogin { model.setOpensAtLogin(true) }
        }
    }
}

private struct LaunchStep: View {
    @EnvironmentObject var model: AppModel
    var close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(model.isRunning ? "Comms is running" : "Start Comms").font(.title2.bold())

            VStack(alignment: .leading, spacing: 6) {
                ServiceRow(service: model.postgres)
                ServiceRow(service: model.valkey)
                ServiceRow(service: model.comms)
                BlueBubblesRow(status: model.blueBubbles)
            }
            .frame(maxWidth: 360)

            switch model.phase {
            case .idle:
                Button("Start Comms") {
                    model.finishSetup()
                    Task { await model.startServer() }
                }
                .buttonStyle(.borderedProminent)
            case .starting(let message):
                HStack { ProgressView().controlSize(.small); Text(message) }
                Note("The first start takes a minute while Comms sets up its database.")
            case .stopping:
                HStack { ProgressView().controlSize(.small); Text("Stopping…") }
            case .failed(let message):
                Text(message).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button("Try again") { Task { await model.startServer() } }
                    Button("Show logs") { NSWorkspace.shared.open(Paths.logs) }
                }
            case .running:
                VStack(alignment: .leading, spacing: 10) {
                    Numbered(1, "Click Open Comms and create your admin account.")
                    Numbered(2, model.blueBubbles.isReady
                        ? "Comms takes you straight to connecting iMessage. It's one click: everything is filled in."
                        : "Then connect iMessage from Settings → Inboxes once BlueBubbles is ready.")
                    Numbered(3, "Come back here and click Continue to invite your team.")
                }
                Button("Open Comms") { model.openComms() }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                Note("Comms lives in your menu bar. Click the speech bubbles up there any time.")
            }
        }
        .onAppear {
            // Nothing left to decide: start right away instead of waiting for a click.
            if model.phase == .idle {
                model.finishSetup()
                Task { await model.startServer() }
            }
        }
    }
}

private struct TeamStep: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Invite your team").font(.title2.bold())
            Text("Teammates use Comms Desktop on Windows, Mac or Linux, or any browser or phone. On this Wi-Fi the app finds this Mac by itself.")
                .fixedSize(horizontal: false, vertical: true)

            HStack(alignment: .top, spacing: 20) {
                VStack(alignment: .leading, spacing: 10) {
                    Numbered(1, "In Comms, open Settings → People and click Invite teammate. Each person gets their own link and picks their own password.")
                    Numbered(2, "Or send everyone the general invite below: download links and the team link, ready for Slack, Teams or an email.")
                    CopyInviteButton(prominent: true)
                        .padding(.top, 4)
                    LinkRow(label: "Team link", value: model.teamURL)
                    if let url = model.tunnelURL {
                        LinkRow(label: "Away from the office", value: url)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                if let qr = Invite.qrCode(for: model.tunnelURL ?? model.teamURL) {
                    VStack(spacing: 6) {
                        Image(nsImage: qr)
                            .interpolation(.none)
                            .resizable()
                            .frame(width: 132, height: 132)
                            .padding(8)
                            .background(Color.white, in: RoundedRectangle(cornerRadius: 10))
                        Text("Open on a phone").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }

            if model.tunnelURL == nil {
                Note("Working away from the office? Turn on Remote access in Settings for a link that works anywhere.")
            }
        }
    }
}

// MARK: - Bits

private struct Bullet: View {
    var text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "checkmark").font(.caption.bold()).foregroundStyle(Color.accentColor)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct Numbered: View {
    var number: Int
    var text: String
    init(_ number: Int, _ text: String) {
        self.number = number
        self.text = text
    }
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(number).").monospacedDigit().foregroundStyle(.secondary)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct Note: View {
    var text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Label(text, systemImage: "lightbulb").font(.callout).foregroundStyle(.secondary)
    }
}

struct SettingLabel: View {
    var title: String
    var detail: String
    init(_ title: String, _ detail: String) {
        self.title = title
        self.detail = detail
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
            Text(detail).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
}

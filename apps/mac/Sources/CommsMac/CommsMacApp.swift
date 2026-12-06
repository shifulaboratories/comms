import AppKit
import SwiftUI

@main
struct CommsMacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        MenuBarExtra {
            MenuContent()
                .environmentObject(delegate.model)
                .environmentObject(delegate.updater)
        } label: {
            MenuBarIcon(model: delegate.model)
        }
        .menuBarExtraStyle(.window)
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let model = AppModel()
    let updater = Updater()
    private var windows: [String: NSWindow] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        if CommandLine.arguments.contains("--self-test") {
            runSelfTest()
            return
        }
        if MacSystem.runningOutsideApplications {
            offerMoveToApplications()
        }
        updater.start()
        if model.settings.setupComplete {
            Task { await model.startServer() }
        } else {
            showSetup()
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard model.phase != .idle else { return .terminateNow }
        // Stop Postgres cleanly; a hard kill would make it run recovery next time.
        Task {
            await model.stopServer()
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    /// `Comms.app/Contents/MacOS/Comms --self-test`: start everything exactly as
    /// the app does, check Comms answers, stop, and exit 0 or 1. CI runs this
    /// on a real Mac for every build.
    private func runSelfTest() {
        Task {
            await model.startServer()
            var ok = model.isRunning
            if ok {
                // The first-run page must render, not just the health check.
                ok = await Probe.httpOK(model.localURL.appendingPathComponent("setup"), timeout: 30)
            }
            let summary = ok ? "OK" : "FAILED: \(model.phase)"
            print("[self-test] \(summary)")
            for service in model.coreServices {
                print("[self-test] \(service.name): \(service.state)")
            }
            await model.stopServer()
            exit(ok ? 0 : 1)
        }
    }

    // MARK: Windows

    func showSetup() {
        show(id: "setup", title: "Set up Comms", size: NSSize(width: 620, height: 560)) {
            SetupView(close: { [weak self] in self?.windows["setup"]?.close() })
        }
    }

    func showSettings() {
        show(id: "settings", title: "Comms Settings", size: NSSize(width: 560, height: 600)) {
            SettingsView()
        }
    }

    private func show<V: View>(id: String, title: String, size: NSSize, @ViewBuilder content: () -> V) {
        if let window = windows[id] {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            return
        }
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = title
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(
            rootView: content().environmentObject(model).environmentObject(updater)
        )
        window.center()
        windows[id] = window
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func offerMoveToApplications() {
        let alert = NSAlert()
        alert.messageText = "Move Comms to your Applications folder?"
        alert.informativeText = "Comms needs to live in Applications to start by itself when this Mac restarts."
        alert.addButton(withTitle: "Move to Applications")
        alert.addButton(withTitle: "Not Now")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do {
            try MacSystem.moveToApplications()
        } catch {
            NSAlert(error: error).runModal()
        }
    }
}

extension NSApplication {
    @MainActor var commsDelegate: AppDelegate? { delegate as? AppDelegate }
}

/// Menu bar icon: a speech bubble, filled while Comms is serving.
struct MenuBarIcon: View {
    @ObservedObject var model: AppModel

    var body: some View {
        Image(systemName: symbol)
    }

    private var symbol: String {
        switch model.phase {
        case .running: return model.blueBubbles.isReady ? "bubble.left.and.bubble.right.fill" : "bubble.left.and.exclamationmark.bubble.right"
        case .failed: return "exclamationmark.bubble"
        default: return "bubble.left.and.bubble.right"
        }
    }
}

import AppKit
import CoreImage
import SwiftUI

/// What the person setting Comms up sends their team: where Comms is, and
/// where to get the app for their computer.
enum Invite {
    static let releases = "https://github.com/shifulaboratories/comms/releases/latest/download"

    static func message(teamURL: String, remoteURL: String?) -> String {
        var lines = [
            "We're answering customer messages in Comms now.",
            "",
            "1. Get the app for your computer:",
            "   Windows: \(releases)/Comms-Desktop-Setup.exe",
            "   Mac: \(releases)/Comms-Desktop-Mac.dmg",
            "   Linux: \(releases)/Comms-Desktop-Linux.AppImage",
            "   (Or just use a browser or your phone.)",
            "2. Open it. On the office Wi-Fi it finds Comms by itself; otherwise paste this link:",
            "   \(teamURL)",
        ]
        if let remoteURL {
            lines.append("   Away from the office: \(remoteURL)")
        }
        lines.append("3. I'll send you a personal invite link to choose your password. Open it in the app or a browser.")
        return lines.joined(separator: "\n")
    }

    static func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    /// A QR code for phones: point the camera at the screen to open Comms.
    static func qrCode(for text: String, size: CGFloat = 132) -> NSImage? {
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let output = filter.outputImage else { return nil }
        let scale = size / output.extent.width
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let rep = NSCIImageRep(ciImage: scaled)
        let image = NSImage(size: rep.size)
        image.addRepresentation(rep)
        return image
    }
}

/// "Copy invite" with a moment of "Copied" feedback.
struct CopyInviteButton: View {
    @EnvironmentObject var model: AppModel
    var prominent = false
    @State private var copied = false

    var body: some View {
        let button = Button(copied ? "Copied. Paste it to your team" : "Copy invite") {
            Invite.copy(model.inviteMessage)
            copied = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { copied = false }
        }
        if prominent {
            button.buttonStyle(.borderedProminent)
        } else {
            button
        }
    }
}

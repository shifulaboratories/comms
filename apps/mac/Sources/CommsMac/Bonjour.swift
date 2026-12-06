import Foundation

/// Announces Comms on the local network as `_comms._tcp`, so Comms Desktop
/// on teammates' computers (Windows, Mac, Linux) lists this Mac by itself and
/// nobody has to type an address.
///
/// The announcement only says "Comms is on this Mac, port N". Signing in
/// still needs an account, exactly as it does in a browser.
@MainActor
final class Bonjour {
    private var service: NetService?

    func publish(port: Int) {
        stop()
        let name = Host.current().localizedName.map { "Comms on \($0)" } ?? "Comms"
        let service = NetService(domain: "local.", type: "_comms._tcp.", name: name, port: Int32(port))
        service.setTXTRecord(NetService.data(fromTXTRecord: ["path": Data("/inbox".utf8)]))
        service.publish()
        self.service = service
    }

    func stop() {
        service?.stop()
        service = nil
    }
}

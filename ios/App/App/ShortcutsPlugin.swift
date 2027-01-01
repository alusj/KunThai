import UIKit
import Capacitor

// The menu of the KunThai icon on the Home Screen (touch and hold). The web
// app decides what is in it, in KunThai's language, for the person who is
// signed in (src/Backend/services/iconMenuService.js): set() replaces it, an
// empty list removes it. A choice (SceneDelegate) reaches the web app as the
// "chosen" event with its id, also when KunThai was closed: it waits here for
// the plugin, and there until the app listens.
enum KunThaiShortcuts {
    fileprivate static weak var plugin: KunThaiShortcutsPlugin?
    private static var waiting: String?

    static func choose(_ item: UIApplicationShortcutItem) {
        waiting = item.type
        deliver()
    }

    fileprivate static func deliver() {
        guard let plugin, let id = waiting else { return }
        waiting = nil
        plugin.notifyListeners("chosen", data: ["id": id], retainUntilConsumed: true)
    }

    fileprivate static let symbols = [
        "messages": "message",
        "book": "mappin.and.ellipse",
        "requests": "bell.badge",
        "search": "magnifyingglass",
        "orders": "bag",
        "post": "square.and.pencil",
    ]
}

@objc(KunThaiShortcutsPlugin)
public class KunThaiShortcutsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KunThaiShortcutsPlugin"
    public let jsName = "KunThaiShortcuts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        KunThaiShortcuts.plugin = self
        KunThaiShortcuts.deliver()
    }

    @objc func set(_ call: CAPPluginCall) {
        let items = (call.getArray("items") ?? []).compactMap { entry -> UIApplicationShortcutItem? in
            guard let item = entry as? JSObject, let id = item["id"] as? String, let symbol = KunThaiShortcuts.symbols[id],
                  let title = item["title"] as? String, !title.isEmpty else { return nil }
            return UIApplicationShortcutItem(
                type: id, localizedTitle: title, localizedSubtitle: nil,
                icon: UIApplicationShortcutIcon(systemImageName: symbol)
            )
        }
        DispatchQueue.main.async {
            UIApplication.shared.shortcutItems = items
            call.resolve()
        }
    }
}

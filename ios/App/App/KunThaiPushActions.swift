import Foundation
import UIKit
import UserNotifications
import Capacitor

// Answer buttons on UrRide pushes (iPhone side).
//
// send-native-push gives a new ride request the category KT_RIDE_REQUEST
// (Accept / Decline) and "operator arrived" KT_OPERATOR_ARRIVED (I'm coming /
// OK), registered here. Accept opens KunThai (a foreground action) and reaches
// the web app through @capacitor/push-notifications as actionId "KT_ACCEPT".
// Decline and I'm coming run without opening the app: the push's signed token
// is posted to the push-action function, from a background launch too. OK
// only clears the notification.
//
// iOS hands notification responses to one delegate, set before launch ends
// (AppDelegate.install), or a Decline tapped while KunThai was closed is lost.
// Capacitor sets its own router as the delegate once the bridge exists;
// KunThaiBridgeViewController then calls adopt(), and this passes everything
// that is not one of its own buttons on to that router, as before. A tap that
// arrives before the bridge exists waits for it.
//
// Button words come from the web app in KunThai's language (KunThaiPushPlugin
// setLabels); English until it has sent them.
final class KunThaiPushActions: NSObject, UNUserNotificationCenterDelegate {
    static let shared = KunThaiPushActions()

    static let requestCategory = "KT_RIDE_REQUEST"
    static let arrivalCategory = "KT_OPERATOR_ARRIVED"
    private static let labelsKey = "KunThaiPushLabels"
    private static let pendingLimit: TimeInterval = 25

    private var next: UNUserNotificationCenterDelegate?
    private var pending: [(UNNotificationResponse, () -> Void)] = []
    private let lock = NSLock()

    private enum Outcome { case done, unavailable, failed }

    // AppDelegate.didFinishLaunching.
    func install() {
        registerCategories()
        UNUserNotificationCenter.current().delegate = self
    }

    // KunThaiBridgeViewController.capacitorDidLoad: Capacitor's router.
    func adopt(_ router: UNUserNotificationCenterDelegate?) {
        lock.lock()
        if let router, router !== self { next = router }
        let waiting = pending
        pending = []
        lock.unlock()
        UNUserNotificationCenter.current().delegate = self
        waiting.forEach { forward($0.0, completion: $0.1) }
    }

    // MARK: Words

    func saveLabels(_ labels: [String: String]) {
        UserDefaults.standard.set(labels, forKey: Self.labelsKey)
        registerCategories()
    }

    private func label(_ key: String, _ fallback: String) -> String {
        let saved = UserDefaults.standard.dictionary(forKey: Self.labelsKey) as? [String: String]
        let value = saved?[key]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return value.isEmpty ? fallback : value
    }

    private func registerCategories() {
        let accept = UNNotificationAction(
            identifier: "KT_ACCEPT", title: label("accept", "Accept"), options: [.foreground],
            icon: UNNotificationActionIcon(systemImageName: "checkmark.circle")
        )
        let decline = UNNotificationAction(
            identifier: "KT_DECLINE", title: label("decline", "Decline"), options: [.destructive],
            icon: UNNotificationActionIcon(systemImageName: "xmark.circle")
        )
        let coming = UNNotificationAction(
            identifier: "KT_COMING", title: label("coming", "I'm coming"), options: [],
            icon: UNNotificationActionIcon(systemImageName: "figure.walk")
        )
        let ok = UNNotificationAction(identifier: "KT_OK", title: label("ok", "OK"), options: [])
        let request = UNNotificationCategory(
            identifier: Self.requestCategory, actions: [accept, decline], intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: label("newRequest", "New UrRide request"), options: []
        )
        let arrival = UNNotificationCategory(
            identifier: Self.arrivalCategory, actions: [coming, ok], intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: label("operatorArrived", "Your operator has arrived"), options: []
        )
        let center = UNUserNotificationCenter.current()
        center.getNotificationCategories { existing in
            let others = existing.filter { $0.identifier != Self.requestCategory && $0.identifier != Self.arrivalCategory }
            center.setNotificationCategories(others.union([request, arrival]))
        }
    }

    // MARK: Delegate

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        lock.lock()
        let router = next
        lock.unlock()
        if router?.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler) == nil {
            completionHandler([])
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        switch response.actionIdentifier {
        case "KT_DECLINE":
            answer(response, action: "decline", completion: completionHandler)
        case "KT_COMING":
            answer(response, action: "coming", completion: completionHandler)
        case "KT_OK":
            completionHandler()
        default:
            forward(response, completion: completionHandler)
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, openSettingsFor notification: UNNotification?) {
        lock.lock()
        let router = next
        lock.unlock()
        router?.userNotificationCenter?(center, openSettingsFor: notification)
    }

    private func forward(_ response: UNNotificationResponse, completion: @escaping () -> Void) {
        lock.lock()
        guard let router = next else {
            // The bridge is still starting: hand it over in adopt(). Should it
            // never come (a background launch), iOS still gets its answer.
            pending.append((response, completion))
            lock.unlock()
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.pendingLimit) { [weak self] in
                self?.dropPending(response)
            }
            return
        }
        lock.unlock()
        if router.userNotificationCenter?(UNUserNotificationCenter.current(), didReceive: response, withCompletionHandler: completion) == nil {
            completion()
        }
    }

    private func dropPending(_ response: UNNotificationResponse) {
        lock.lock()
        let index = pending.firstIndex { $0.0 === response }
        let entry = index.map { pending.remove(at: $0) }
        lock.unlock()
        entry?.1()
    }

    // MARK: Decline / I'm coming

    private func answer(_ response: UNNotificationResponse, action: String, completion: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        guard let token = info["kt_action_token"] as? String, !token.isEmpty,
              let endpoint = (info["kt_action_url"] as? String).flatMap(URL.init(string:)),
              endpoint.scheme == "https" else {
            showNote(.failed, action: action, info: info, then: completion)
            return
        }
        var backgroundTask = UIBackgroundTaskIdentifier.invalid
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "KunThaiPushAnswer") {
            UIApplication.shared.endBackgroundTask(backgroundTask)
            backgroundTask = .invalid
        }
        let finish = {
            completion()
            if backgroundTask != .invalid {
                UIApplication.shared.endBackgroundTask(backgroundTask)
                backgroundTask = .invalid
            }
        }

        var request = URLRequest(url: endpoint, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["token": token])
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let outcome: Outcome
            if error != nil || status == 0 {
                outcome = .failed
            } else if status == 401 || status == 403 {
                outcome = .unavailable
            } else if (200..<300).contains(status) {
                let body = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
                outcome = (body?["ok"] as? Bool) == true ? .done : .unavailable
            } else {
                outcome = .failed
            }
            DispatchQueue.main.async {
                guard let self else { finish(); return }
                self.showNote(outcome, action: action, info: info, then: finish)
            }
        }.resume()
    }

    // Done needs no note (the notification has already gone, as iOS does for
    // any button). Otherwise a quiet one says why; tapping it opens KunThai.
    private func showNote(_ outcome: Outcome, action: String, info: [AnyHashable: Any], then: @escaping () -> Void) {
        guard outcome != .done else { then(); return }
        let decline = action == "decline"
        let content = UNMutableNotificationContent()
        switch outcome {
        case .unavailable:
            content.title = decline
                ? label("unavailable", "This request is no longer available")
                : label("tripUnavailable", "This trip has changed. Open KunThai to see it.")
        default:
            content.title = decline
                ? label("declineFailed", "Couldn't decline. Open KunThai to answer.")
                : label("comingFailed", "Couldn't send. Open KunThai to tell your operator.")
        }
        content.sound = nil
        content.threadIdentifier = "kunthai-answer"
        var userInfo: [String: Any] = [:]
        for key in ["route", "kind", "kt_trip"] {
            if let value = info[key] as? String { userInfo[key] = value }
        }
        content.userInfo = userInfo
        let trip = (info["kt_trip"] as? String) ?? UUID().uuidString
        let note = UNNotificationRequest(identifier: "kt-answer-\(trip)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(note) { _ in then() }
    }
}

// The web app's side (src/Backend/services/pushAnswerButtons.js).
@objc(KunThaiPushPlugin)
public class KunThaiPushPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KunThaiPushPlugin"
    public let jsName = "KunThaiPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "features", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLabels", returnType: CAPPluginReturnPromise),
    ]

    @objc func features(_ call: CAPPluginCall) {
        call.resolve(["features": ["trip_actions"]])
    }

    @objc func setLabels(_ call: CAPPluginCall) {
        let labels = (call.getObject("labels") ?? [:]).compactMapValues { $0 as? String }
        KunThaiPushActions.shared.saveLabels(labels)
        call.resolve()
    }
}

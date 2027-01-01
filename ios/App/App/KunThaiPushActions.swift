import Foundation
import UIKit
import UserNotifications
import Capacitor

// Answer buttons on pushes (iPhone side), none of which open KunThai.
//
// send-native-push gives a new ride request the category KT_RIDE_REQUEST
// (Accept / Decline), "operator arrived" KT_OPERATOR_ARRIVED (I'm coming /
// OK) and a chat message KT_MESSAGE (Reply / Mark as read), registered here.
// The push's signed token is posted to the push-action function, from a
// background launch too. Accept then says who to pick up and where (and late
// in the evening, to check first). Reply asks to unlock first: it speaks for
// the person. OK only clears the notification.
//
// A reply that could not be sent is kept in a note (KT_UNSENT): "Try again"
// sends the same words with the same id, so never twice. The words are kept
// here too, until KunThai is opened: it takes them (takeUnsent) and puts them
// back in that chat's message box.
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
    static let messageCategory = "KT_MESSAGE"
    static let unsentCategory = "KT_UNSENT"
    private static let labelsKey = "KunThaiPushLabels"
    private static let unsentKey = "KunThaiUnsentReplies"
    private static let answerNote = "kt-answer-"
    private static let unsentNote = "kt-unsent-"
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
            identifier: "KT_ACCEPT", title: label("accept", "Accept"), options: [],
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
        let reply = UNTextInputNotificationAction(
            identifier: "KT_REPLY", title: label("reply", "Reply"), options: [.authenticationRequired],
            icon: UNNotificationActionIcon(systemImageName: "arrowshape.turn.up.left"),
            textInputButtonTitle: label("send", "Send"), textInputPlaceholder: label("replyHint", "Write a reply")
        )
        let read = UNNotificationAction(
            identifier: "KT_READ", title: label("markRead", "Mark as read"), options: [],
            icon: UNNotificationActionIcon(systemImageName: "checkmark.circle")
        )
        let again = UNNotificationAction(
            identifier: "KT_AGAIN", title: label("tryAgain", "Try again"), options: [],
            icon: UNNotificationActionIcon(systemImageName: "arrow.clockwise")
        )
        let message = UNNotificationCategory(
            identifier: Self.messageCategory, actions: [reply, read], intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: label("newMessage", "New message"), options: []
        )
        let unsent = UNNotificationCategory(
            identifier: Self.unsentCategory, actions: [again], intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: label("notSent", "Not sent"), options: []
        )
        let ours: Set<UNNotificationCategory> = [request, arrival, message, unsent]
        let names = Set(ours.map(\.identifier))
        let center = UNUserNotificationCenter.current()
        center.getNotificationCategories { existing in
            center.setNotificationCategories(existing.filter { !names.contains($0.identifier) }.union(ours))
        }
    }

    // MARK: Delegate

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if Self.isOurNote(notification) {
            // An answer that finished as KunThai was opened.
            completionHandler([.banner, .list])
            return
        }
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
        let info = response.notification.request.content.userInfo
        switch response.actionIdentifier {
        case "KT_ACCEPT":
            accept(response, completion: completionHandler)
        case "KT_REPLY":
            reply(info, words: (response as? UNTextInputNotificationResponse)?.userText ?? "",
                  id: UUID().uuidString.lowercased(), completion: completionHandler)
        case "KT_AGAIN":
            reply(info, words: info["kt_draft"] as? String ?? "",
                  id: info["kt_reply_id"] as? String ?? UUID().uuidString.lowercased(), completion: completionHandler)
        case "KT_READ":
            // Nothing to say when it fails: the message is still unread in KunThai.
            send(info, token: "kt_chat_token", then: { _, _, finish in
                self.clearChat(info, then: finish)
            }, completion: completionHandler)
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
        // The notes below are made on the phone. Capacitor's router keeps those
        // for a plugin KunThai does not have, so its push handler opens them,
        // like the pushes they came from.
        if Self.isOurNote(response.notification), let push = (router as? NotificationRouter)?.pushNotificationHandler {
            push.didReceive(response: response)
            completion()
            return
        }
        if router.userNotificationCenter?(UNUserNotificationCenter.current(), didReceive: response, withCompletionHandler: completion) == nil {
            completion()
        }
    }

    private static func isOurNote(_ notification: UNNotification) -> Bool {
        let id = notification.request.identifier
        return id.hasPrefix(answerNote) || id.hasPrefix(unsentNote)
    }

    private func dropPending(_ response: UNNotificationResponse) {
        lock.lock()
        let index = pending.firstIndex { $0.0 === response }
        let entry = index.map { pending.remove(at: $0) }
        lock.unlock()
        entry?.1()
    }

    // MARK: Answering

    // Posts the push's signed token (a chat reply also its words and id) to
    // push-action, and hands over what came of it. `then` gets a closure to
    // call when it has finished; only then does iOS put KunThai back to sleep.
    private func send(_ info: [AnyHashable: Any], token key: String, extra: [String: String] = [:],
                      then: @escaping (Outcome, [String: Any], @escaping () -> Void) -> Void,
                      completion: @escaping () -> Void) {
        guard let token = info[key] as? String, !token.isEmpty,
              let endpoint = (info["kt_action_url"] as? String).flatMap(URL.init(string:)),
              endpoint.scheme == "https" else {
            then(.failed, [:], completion)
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
        request.httpBody = try? JSONSerialization.data(withJSONObject: extra.merging(["token": token]) { _, new in new })
        URLSession.shared.dataTask(with: request) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let body = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
            let outcome: Outcome
            if error != nil || status == 0 {
                outcome = .failed
            } else if status == 401 || status == 403 {
                outcome = .unavailable
            } else if (200..<300).contains(status) {
                outcome = (body["ok"] as? Bool) == true ? .done : .unavailable
            } else {
                outcome = .failed
            }
            DispatchQueue.main.async {
                then(outcome, body) { DispatchQueue.main.async(execute: finish) }
            }
        }.resume()
    }

    private func answer(_ response: UNNotificationResponse, action: String, completion: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        send(info, token: "kt_action_token", then: { outcome, _, finish in
            self.showNote(outcome, action: action, title: self.asked(response), info: info, then: finish)
        }, completion: completion)
    }

    // MARK: Accept

    private func accept(_ response: UNNotificationResponse, completion: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        send(info, token: "kt_accept_token", then: { outcome, details, finish in
            var title = self.label("notAccepted", "Not accepted yet")
            var body = ""
            switch outcome {
            case .done:
                title = self.label("accepted", "Accepted")
                body = self.acceptedText(details)
            case .failed:
                body = self.label("acceptFailed", "No connection. Tap to answer in KunThai.")
            case .unavailable:
                switch details["reason"] as? String ?? "" {
                case "taken":
                    title = self.asked(response)
                    body = self.label("taken", "Another operator accepted this trip")
                case "withdrawn":
                    title = self.asked(response)
                    body = self.label("withdrawn", "This request was cancelled")
                case "busy": body = self.label("busy", "Finish your current trip first.")
                case "blocked": body = self.label("acceptInApp", "Tap to answer in KunThai.")
                default:
                    title = self.asked(response)
                    body = self.label("unavailable", "This request is no longer available")
                }
            }
            self.note(title, body: body, info: info, then: finish)
        }, completion: completion)
    }

    private func acceptedText(_ details: [String: Any]) -> String {
        let delivery = details["delivery"] as? Bool ?? false
        let name = details["name"] as? String ?? ""
        let place = details["place"] as? String ?? ""
        let pickup = KunThaiLateHour.date(details["scheduled_at"] as? String)
        let later = pickup.map { $0.timeIntervalSinceNow > 30 * 60 } ?? false
        var parts: [String] = []
        if !name.isEmpty, !place.isEmpty {
            var spot = place
            if later, let pickup {
                spot += " (\(DateFormatter.localizedString(from: pickup, dateStyle: .medium, timeStyle: .short)))"
            }
            parts.append((delivery
                ? label("collect", "Collect the parcel from {name} at {place}.")
                : label("pickUp", "Pick up {name} at {place}."))
                .replacingOccurrences(of: "{name}", with: name)
                .replacingOccurrences(of: "{place}", with: spot))
        }
        if KunThaiLateHour.isLate(later ? pickup ?? Date() : Date()) {
            parts.append(delivery
                ? label("lateParcel", "It is late. Check the pickup place and the sender before you go.")
                : label("lateRide", "It is late. Check the pickup place and the passenger before you go."))
        }
        parts.append(label("openTrip", "Tap to open the trip."))
        return parts.joined(separator: " ")
    }

    // MARK: Reply

    private func reply(_ info: [AnyHashable: Any], words typed: String, id: String, completion: @escaping () -> Void) {
        let words = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { completion(); return }
        keepUnsent(id, nil)
        send(info, token: "kt_chat_token", extra: ["text": words, "id": id], then: { outcome, _, finish in
            if outcome == .done { self.clearChat(info, then: finish); return }
            let content = UNMutableNotificationContent()
            content.title = self.label("notSent", "Not sent")
            content.body = (outcome == .failed
                ? self.label("notSentBody", "Tap to try again. Your words are kept.")
                : self.label("replyRefused", "Tap to open the chat. Your words are kept.")) + "\n\n" + words
            if outcome == .failed { content.categoryIdentifier = Self.unsentCategory }
            content.threadIdentifier = "kunthai-answer"
            var kept = Self.strings(info, ["route", "kind", "kt_action_url", "kt_chat_token"])
            self.keepUnsent(id, ["route": kept["route"] ?? "", "words": words])
            kept["kt_draft"] = words
            kept["kt_reply_id"] = id
            content.userInfo = kept
            // One note per unsent reply, so a second one never replaces the first.
            let request = UNNotificationRequest(identifier: Self.unsentNote + id, content: content, trigger: nil)
            UNUserNotificationCenter.current().add(request) { _ in finish() }
        }, completion: completion)
    }

    // nil: it is being sent (again), so no longer waiting.
    private func keepUnsent(_ id: String, _ reply: [String: String]?) {
        lock.lock()
        defer { lock.unlock() }
        var all = UserDefaults.standard.dictionary(forKey: Self.unsentKey) as? [String: [String: String]] ?? [:]
        guard reply != nil || all[id] != nil else { return }
        all[id] = reply
        UserDefaults.standard.set(all, forKey: Self.unsentKey)
    }

    // The replies still waiting, for KunThai's message boxes; their notes go.
    func takeUnsent() -> [[String: String]] {
        lock.lock()
        let all = UserDefaults.standard.dictionary(forKey: Self.unsentKey) as? [String: [String: String]] ?? [:]
        UserDefaults.standard.removeObject(forKey: Self.unsentKey)
        lock.unlock()
        if !all.isEmpty {
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: all.keys.map { Self.unsentNote + $0 })
        }
        return Array(all.values)
    }

    // The chat is answered: its other notifications go too, and the number on
    // the icon counts what is still there.
    private func clearChat(_ info: [AnyHashable: Any], then: @escaping () -> Void) {
        guard let route = info["route"] as? String, !route.isEmpty else { then(); return }
        let answered = Date()
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { shown in
            let chat = shown.filter {
                $0.request.content.categoryIdentifier == Self.messageCategory
                    && $0.request.content.userInfo["route"] as? String == route && $0.date <= answered
            }
            center.removeDeliveredNotifications(withIdentifiers: chat.map(\.request.identifier))
            let left = shown.count - chat.count
            if #available(iOS 16.0, *) {
                center.setBadgeCount(left) { _ in then() }
            } else {
                DispatchQueue.main.async {
                    UIApplication.shared.applicationIconBadgeNumber = left
                    then()
                }
            }
        }
    }

    // MARK: Notes

    private static func strings(_ info: [AnyHashable: Any], _ keys: [String]) -> [String: String] {
        keys.reduce(into: [:]) { kept, key in kept[key] = info[key] as? String }
    }

    // The request's own title stays on its answer ("Aminata wants to book you"),
    // so the sentence goes below it, where a long one wraps instead of being cut.
    private func asked(_ response: UNNotificationResponse) -> String {
        let title = response.notification.request.content.title
        return title.isEmpty ? "KunThai" : title
    }

    // Done needs no note (the notification has already gone, as iOS does for
    // any button). Otherwise a quiet one says why; tapping it opens KunThai.
    private func showNote(_ outcome: Outcome, action: String, title: String, info: [AnyHashable: Any], then: @escaping () -> Void) {
        guard outcome != .done else { then(); return }
        let decline = action == "decline"
        switch outcome {
        case .unavailable:
            note(title, body: decline
                ? label("unavailable", "This request is no longer available")
                : label("tripUnavailable", "This trip has changed. Open KunThai to see it."), info: info, then: then)
        default:
            note(title, body: decline
                ? label("declineFailed", "Couldn't decline. Open KunThai to answer.")
                : label("comingFailed", "Couldn't send. Open KunThai to tell your operator."), info: info, then: then)
        }
    }

    // About one trip; tapping it opens that trip.
    private func note(_ title: String, body: String, info: [AnyHashable: Any], then: @escaping () -> Void) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = nil
        content.threadIdentifier = "kunthai-answer"
        content.userInfo = Self.strings(info, ["route", "kind", "kt_trip"])
        let trip = (info["kt_trip"] as? String) ?? UUID().uuidString
        let request = UNNotificationRequest(identifier: Self.answerNote + trip, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { _ in then() }
    }
}

// When accepting comes with "It is late. Check ... before you go": the hours
// of the app's own safety card (lateHourBooking.js), 19:30 to 06:30 on the
// operator's phone, at the time of the pickup.
enum KunThaiLateHour {
    static func isLate(_ date: Date, calendar: Calendar = .current) -> Bool {
        let clock = calendar.dateComponents([.hour, .minute], from: date)
        let minutes = (clock.hour ?? 12) * 60 + (clock.minute ?? 0)
        return minutes >= 19 * 60 + 30 || minutes < 6 * 60 + 30
    }

    // The database's "2026-12-31T20:15:00+00:00", with or without parts of a second.
    static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let format = ISO8601DateFormatter()
        if let date = format.date(from: value) { return date }
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return format.date(from: value)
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
        CAPPluginMethod(name: "takeUnsent", returnType: CAPPluginReturnPromise),
    ]

    @objc func features(_ call: CAPPluginCall) {
        call.resolve(["features": ["trip_actions"]])
    }

    @objc func takeUnsent(_ call: CAPPluginCall) {
        call.resolve(["replies": KunThaiPushActions.shared.takeUnsent()])
    }

    @objc func setLabels(_ call: CAPPluginCall) {
        let labels = (call.getObject("labels") ?? [:]).compactMapValues { $0 as? String }
        KunThaiPushActions.shared.saveLabels(labels)
        call.resolve()
    }
}

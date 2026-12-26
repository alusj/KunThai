import Capacitor
import Contacts
import ContactsUI
import SwiftUI
import UIKit

// "Import contacts" in Explore > Connections: reads the names, phone numbers
// and email addresses in the address book, after iOS has asked the person.
// Nothing is changed or kept here; the web app sends only the numbers and
// emails on to find accounts (src/Backend/services/explore/contactsService.js).
//
// iOS 18 lets the person share only some contacts ("limited"). chooseMore
// opens the system's list so they can add others.
@objc(KunThaiContactsPlugin)
public class KunThaiContactsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KunThaiContactsPlugin"
    public let jsName = "KunThaiContacts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "chooseMore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
    ]

    private static func access() -> String {
        let status = CNContactStore.authorizationStatus(for: .contacts)
        if #available(iOS 18.0, *), status == .limited { return "limited" }
        switch status {
        case .authorized: return "granted"
        case .notDetermined: return "prompt"
        default: return "denied"
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(["access": Self.access()])
    }

    @objc func read(_ call: CAPPluginCall) {
        let store = CNContactStore()
        guard Self.access() == "prompt" else {
            answer(call, from: store)
            return
        }
        store.requestAccess(for: .contacts) { _, _ in
            self.answer(call, from: store)
        }
    }

    private func answer(_ call: CAPPluginCall, from store: CNContactStore) {
        let access = Self.access()
        guard access == "granted" || access == "limited" else {
            // Still "prompt" when the question closed without an answer.
            call.resolve(["access": access, "contacts": []])
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let keys: [CNKeyDescriptor] = [
                CNContactFormatter.descriptorForRequiredKeys(for: .fullName),
                CNContactOrganizationNameKey as CNKeyDescriptor,
                CNContactPhoneNumbersKey as CNKeyDescriptor,
                CNContactEmailAddressesKey as CNKeyDescriptor,
            ]
            var contacts: [[String: Any]] = []
            do {
                try store.enumerateContacts(with: CNContactFetchRequest(keysToFetch: keys)) { contact, _ in
                    let phones = contact.phoneNumbers.map { $0.value.stringValue }
                    let emails = contact.emailAddresses.map { $0.value as String }
                    guard !phones.isEmpty || !emails.isEmpty else { return }
                    let name = CNContactFormatter.string(from: contact, style: .fullName) ?? contact.organizationName
                    contacts.append(["name": name, "phones": phones, "emails": emails])
                }
            } catch {
                call.reject("Your contacts could not be read.", "CONTACTS_FAILED", error)
                return
            }
            call.resolve([
                "access": access,
                "contacts": contacts,
                "regionCountry": CNContactsUserDefaults.shared().countryCode,
            ])
        }
    }

    // Resolves when the list closes, whatever was chosen in it.
    @objc func chooseMore(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard #available(iOS 18.0, *), let presenter = self.bridge?.viewController else {
                call.resolve()
                return
            }
            var host: UIViewController?
            let picker = UIHostingController(rootView: MoreContactsPicker {
                host?.willMove(toParent: nil)
                host?.view.removeFromSuperview()
                host?.removeFromParent()
                host = nil
                call.resolve()
            })
            host = picker
            picker.view.backgroundColor = .clear
            picker.view.frame = .zero
            presenter.addChild(picker)
            presenter.view.addSubview(picker.view)
            picker.didMove(toParent: presenter)
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.resolve()
                return
            }
            UIApplication.shared.open(url) { _ in call.resolve() }
        }
    }
}

// Apple only offers this list to SwiftUI, so an empty view carries it.
@available(iOS 18.0, *)
private struct MoreContactsPicker: View {
    let onClose: () -> Void
    @State private var shown = false

    var body: some View {
        Color.clear
            .contactAccessPicker(isPresented: $shown)
            .onAppear { shown = true }
            .onChange(of: shown) { _, isShown in
                if !isShown { onClose() }
            }
    }
}

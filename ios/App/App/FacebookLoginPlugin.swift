import Foundation
import AuthenticationServices
import Capacitor
import FacebookCore
import FacebookLogin

// Native "Continue with Facebook" for the KunThai iOS app.
//
// The Facebook SDK (Swift package facebook-ios-sdk, product FacebookLogin)
// signs in with the Facebook app or the person's existing Facebook session
// instead of a web page asking for their Facebook password. Kept inside the
// App target like the Apple sign-in plugin. JS side:
// src/Backend/services/facebookNativeSignIn.js.
//
// Returns whatever the SDK produced: an OIDC authentication token (Limited
// Login, used with supabase.auth.signInWithIdToken) and/or a classic access
// token (checked by the facebook-native-signin edge function). Tokens are only
// handed to the web layer of this app; nothing is logged.
//
// App ID, Client Token and the fb<app id> URL scheme are in Info.plist.
//
// privateSignIn is what "Continue with Facebook" uses: KunThai's browser
// sign-in in a system sheet, the same page as on the website. The SDK's own
// page shows Meta's Limited Login notice, with tracking allowed or not. With
// shareLogins true (always, today) the sheet shares Safari's Facebook login;
// without it the sheet is private. login (the SDK) is only the backup for a
// Facebook account the browser sign-in refuses because it shares no email.
@objc(KunThaiFacebookLoginPlugin)
public class KunThaiFacebookLoginPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KunThaiFacebookLoginPlugin"
    public let jsName = "KunThaiFacebookLogin"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "login", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "privateSignIn", returnType: CAPPluginReturnPromise),
    ]

    private let manager = LoginManager()
    private var inProgress = false
    // Held while the private sheet is open (the system does not keep it).
    private var privateSession: ASWebAuthenticationSession?

    override public func load() {
        ApplicationDelegate.shared.initializeSDK()
        // The Facebook app hands the result back through fb<app id>://
        // (SceneDelegate → Capacitor's ApplicationDelegateProxy, which posts
        // this notification for every opened URL).
        NotificationCenter.default.addObserver(self, selector: #selector(handleOpenURL(_:)), name: .capacitorOpenURL, object: nil)
    }

    @objc private func handleOpenURL(_ notification: Notification) {
        guard let object = notification.object as? [String: Any], let url = object["url"] as? URL else { return }
        let options = object["options"] as? [UIApplication.OpenURLOptionsKey: Any] ?? [:]
        DispatchQueue.main.async {
            _ = ApplicationDelegate.shared.application(
                UIApplication.shared,
                open: url,
                sourceApplication: options[.sourceApplication] as? String,
                annotation: options[.annotation]
            )
        }
    }

    // Opens url (the sign-in page, https only) in a private sheet and resolves
    // with the address it ends on (callbackScheme://...), which the JS side
    // turns into a session. Rejects "cancelled" when the sheet is closed.
    @objc func privateSignIn(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), url.scheme == "https",
              let callbackScheme = call.getString("callbackScheme"), !callbackScheme.isEmpty else {
            call.reject("A sign-in address is required.", "bad_request")
            return
        }
        DispatchQueue.main.async {
            if self.inProgress || self.privateSession != nil {
                call.reject("Facebook sign-in is already in progress.", "in_progress")
                return
            }
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { [weak self] callbackURL, error in
                DispatchQueue.main.async {
                    self?.privateSession = nil
                    if let callbackURL {
                        call.resolve(["url": callbackURL.absoluteString])
                    } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                        call.reject("Facebook sign-in was cancelled.", "cancelled")
                    } else {
                        call.reject(error?.localizedDescription ?? "Facebook sign-in failed.", "failed")
                    }
                }
            }
            // shareLogins keeps Safari's Facebook login, for Facebook's
            // one-tap "Continue as <name>".
            session.prefersEphemeralWebBrowserSession = !(call.getBool("shareLogins") ?? false)
            session.presentationContextProvider = self
            self.privateSession = session
            if !session.start() {
                self.privateSession = nil
                call.reject("Could not open Facebook sign-in.", "failed")
            }
        }
    }

    @objc func login(_ call: CAPPluginCall) {
        guard let hashedNonce = call.getString("nonce"), !hashedNonce.isEmpty else {
            call.reject("A nonce is required.", "missing_nonce")
            return
        }
        let permissions = call.getArray("permissions", String.self) ?? ["public_profile", "email"]

        DispatchQueue.main.async {
            if self.inProgress {
                call.reject("Facebook sign-in is already in progress.", "in_progress")
                return
            }
            self.inProgress = true
            // KunThai does not track (PrivacyInfo.xcprivacy: NSPrivacyTracking
            // false; advertiser ID collection and automatic app events are off
            // in Info.plist), so it never shows Apple's App Tracking
            // Transparency prompt. Without that permission the SDK can only use
            // Limited Login, which returns the OIDC authentication token the JS
            // side signs in with. On iPhone this SDK path is only the backup
            // for a Facebook account the browser sign-in refuses (no email);
            // "Continue with Facebook" itself uses privateSignIn.
            self.startLogin(call, permissions: permissions, hashedNonce: hashedNonce)
        }
    }

    private func startLogin(_ call: CAPPluginCall, permissions: [String], hashedNonce: String) {
        do {
            // No switch to the Facebook app (appSwitch: .disabled). Tried on
            // 2026-11-11 with SDK 18.1.1: KunThai handed over correctly, but
            // the Facebook app opened on its feed, never showed its confirm
            // screen and never came back, so sign-in was stuck.
            //
            // Limited Login (tracking: .limited) needs no tracking permission.
            // It returns the OIDC authentication token (name, email and photo),
            // which the JS side signs in with; there is no access token.
            let tracking: LoginTracking = .limited
            guard let configuration = LoginConfiguration(permissions: permissions, tracking: tracking, nonce: hashedNonce, appSwitch: .disabled) else {
                self.inProgress = false
                call.reject("Could not start Facebook sign-in.", "bad_configuration")
                return
            }
            // A stale session from an earlier sign-in must not be reused.
            self.manager.logOut()
            #if DEBUG
            // Debug builds only: why the SDK does or does not switch to the Facebook app.
            var token: NSObjectProtocol?
            token = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
                print("[kt-facebook] left KunThai for another app")
                if let token = token { NotificationCenter.default.removeObserver(token) }
            }
            print("[kt-facebook] mode=\(tracking == .limited ? "limited" : "classic") sdkTracking=\(Settings.shared.isAdvertiserTrackingEnabled) fbauth2=\(UIApplication.shared.canOpenURL(URL(string: "fbauth2://")!)) fbapi=\(UIApplication.shared.canOpenURL(URL(string: "fbapi://")!))")
            #endif

            self.manager.logIn(viewController: self.bridge?.viewController, configuration: configuration) { result in
                self.inProgress = false
                #if DEBUG
                switch result {
                case .cancelled: print("[kt-facebook] result=cancelled")
                case .failed(let error): print("[kt-facebook] result=failed \(error)")
                case .success(_, _, let token): print("[kt-facebook] result=success accessToken=\(token != nil) authToken=\(AuthenticationToken.current != nil)")
                }
                #endif
                switch result {
                case .cancelled:
                    call.reject("Facebook sign-in was cancelled.", "cancelled")
                case .failed(let error):
                    call.reject(error.localizedDescription, "failed")
                case .success(_, let declined, let token):
                    let payload: [String: Any] = [
                        "accessToken": token?.tokenString ?? "",
                        "authenticationToken": AuthenticationToken.current?.tokenString ?? "",
                        "declinedPermissions": declined.map { $0.name },
                    ]
                    // KunThai keeps its own session; the SDK's copy is dropped.
                    self.manager.logOut()
                    call.resolve(payload)
                }
            }
        }
    }
}

extension KunThaiFacebookLoginPlugin: ASWebAuthenticationPresentationContextProviding {
    // The private sheet opens over KunThai's own window.
    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}

import Foundation
import AppTrackingTransparency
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
// privateSignIn ("Use another Facebook account"): the SDK's page shares
// Safari's Facebook login, so it always offered the account logged in there.
// This opens KunThai's browser sign-in in a private sheet instead, which
// shares no logins: the person signs in to whichever account they want.
// With shareLogins true the same sheet shares Safari's Facebook login: the
// plain "Continue with Facebook" when the phone does not allow tracking.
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
            // "Use another Facebook account": no shared cookies, so Safari's
            // Facebook login is not offered. The plain sign-in (shareLogins)
            // keeps it, for Facebook's one-tap "Continue as <name>".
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
            // Facebook only switches to its own app ("Continue as <name>") for
            // a person who allowed tracking; without it the SDK uses Limited
            // Login, a web page that asks for the Facebook password. Apple's
            // prompt is shown once, here, the first time Facebook is chosen.
            // Whatever the answer, sign-in carries on.
            self.requestTrackingIfUndecided {
                // Without tracking permission the SDK can only use Limited
                // Login (limited.facebook.com), and Meta shows its "If you are
                // not using Limited Login ..." notice on that page (still seen
                // on 2026-12-22 with the SDK asking for Limited Login outright).
                // KunThai's browser sign-in on facebook.com has no such notice,
                // so the JS side runs that instead (code use_web).
                guard self.isTrackingAllowed() else {
                    self.inProgress = false
                    call.reject("Facebook sign-in continues in the browser.", "use_web")
                    return
                }
                self.startLogin(call, permissions: permissions, hashedNonce: hashedNonce)
            }
        }
    }

    private func isTrackingAllowed() -> Bool {
        guard #available(iOS 14, *) else { return true }
        return ATTrackingManager.trackingAuthorizationStatus == .authorized
    }

    private func requestTrackingIfUndecided(_ done: @escaping () -> Void) {
        guard #available(iOS 14, *), ATTrackingManager.trackingAuthorizationStatus == .notDetermined else {
            done()
            return
        }
        ATTrackingManager.requestTrackingAuthorization { _ in
            DispatchQueue.main.async { self.whenActiveAgain(done) }
        }
    }

    // Apple's prompt answers as soon as a button is tapped, while it is still
    // going away and KunThai is not active yet. Facebook's sign-in sheet
    // started then never appeared, so the first "Continue with Facebook" did
    // nothing (seen in the Simulator 2026-12-18). Start once KunThai is active
    // again, or after 2 s whatever happens.
    private func whenActiveAgain(_ work: @escaping () -> Void) {
        var started = false
        var observer: NSObjectProtocol?
        let start = {
            guard !started else { return }
            started = true
            if let observer = observer { NotificationCenter.default.removeObserver(observer) }
            work()
        }
        if UIApplication.shared.applicationState == .active {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: start)
            return
        }
        observer = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: start)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: start)
    }

    private func startLogin(_ call: CAPPluginCall, permissions: [String], hashedNonce: String) {
        do {
            // Classic login (tracking enabled) is the mode that can switch to
            // the Facebook app; the SDK itself falls back to Limited Login in
            // its browser sheet when the phone does not allow tracking.
            // No switch to the Facebook app (appSwitch: .disabled). Tried on
            // 2026-11-11 with SDK 18.1.1: KunThai handed over correctly, but
            // the Facebook app opened on its feed, never showed its confirm
            // screen and never came back, so sign-in was stuck. The SDK's own
            // sign-in sheet does return; with tracking allowed it uses the
            // person's Facebook session and offers the Facebook app itself.
            //
            // Without tracking permission Meta only offers Limited Login (its
            // page on limited.facebook.com, in a browser sheet). Asking for the
            // classic mode anyway made that page show Meta's developer warning
            // ("If you are not using Limited Login ... the access token will
            // not be valid"). So ask for Limited Login outright in that case:
            // the same one-tap "Continue as <name>" page, without the warning.
            // It returns the OIDC authentication token (name, email and photo),
            // which the JS side signs in with; there is no access token.
            let tracking: LoginTracking = self.isTrackingAllowed() ? .enabled : .limited
            guard let configuration = LoginConfiguration(permissions: permissions, tracking: tracking, nonce: hashedNonce, appSwitch: .disabled) else {
                self.inProgress = false
                call.reject("Could not start Facebook sign-in.", "bad_configuration")
                return
            }
            // A stale session from an earlier sign-in must not be reused.
            self.manager.logOut()
            #if DEBUG
            // Debug builds only: why the SDK does or does not switch to the Facebook app.
            var attStatus = "n/a"
            if #available(iOS 14, *) { attStatus = String(ATTrackingManager.trackingAuthorizationStatus.rawValue) }
            var token: NSObjectProtocol?
            token = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
                print("[kt-facebook] left KunThai for another app")
                if let token = token { NotificationCenter.default.removeObserver(token) }
            }
            print("[kt-facebook] att=\(attStatus) mode=\(tracking == .limited ? "limited" : "classic") sdkTracking=\(Settings.shared.isAdvertiserTrackingEnabled) fbauth2=\(UIApplication.shared.canOpenURL(URL(string: "fbauth2://")!)) fbapi=\(UIApplication.shared.canOpenURL(URL(string: "fbapi://")!))")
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

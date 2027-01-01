import UIKit
import Capacitor
import WebKit
import Photos
import PhotosUI
import ImageIO
import UniformTypeIdentifiers

// A transient lens over the WebView. The HTML buttons own every tap, drag
// and accessibility action. UIKit supplies the glass and its refraction.
@MainActor
private final class HomeGlass: NSObject, WKScriptMessageHandler {
    private weak var lens: UIVisualEffectView?
    private weak var tabHost: UIView?
    private var scale: CGFloat = 1
    private var slideEnds: CFTimeInterval = 0

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard #available(iOS 26.0, *), message.frameInfo.isMainFrame,
              let webView = message.webView, webView.url?.scheme == "capacitor",
              let data = message.body as? [String: Any], let action = data["action"] as? String else { return }
        switch action {
        case "show":
            reset()
            guard !UIAccessibility.isReduceTransparencyEnabled, !UIAccessibility.isReduceMotionEnabled,
                  let viewport = data["viewport"] as? Double, viewport > 0,
                  let x = data["x"] as? Double, let y = data["y"] as? Double,
                  let width = data["width"] as? Double, let height = data["height"] as? Double else { return }
            scale = webView.bounds.width / viewport
            let center = CGPoint(x: x * scale, y: y * scale)
            guard webView.bounds.contains(center), (1...220).contains(width * scale),
                  (1...100).contains(height * scale) else { return }
            let fromX = (data["fromX"] as? Double).map { $0 * scale }
            let isTab = fromX != nil
            let material = UIGlassEffect(style: .clear)
            material.isInteractive = true
            let glass = UIVisualEffectView(effect: isTab ? material : nil)
            glass.isUserInteractionEnabled = false
            glass.accessibilityElementsHidden = true
            glass.cornerConfiguration = .capsule()
            glass.bounds.size = CGSize(width: width * scale + (isTab ? 14 : 8),
                                       height: height * scale + (isTab ? 20 : 8))
            // UIKit can move the effect layer into its own local coordinates.
            // Keep the tab's horizontal motion in a plain view whose center
            // always uses the same coordinate space as the web buttons.
            let overlay: UIView
            if isTab {
                let host = UIView(frame: glass.bounds)
                host.isUserInteractionEnabled = false
                host.accessibilityElementsHidden = true
                glass.frame = host.bounds
                host.addSubview(glass)
                tabHost = host
                overlay = host
            } else {
                overlay = glass
            }
            overlay.center = center
            webView.addSubview(overlay)
            lens = glass
            if let fromX, webView.bounds.minX...webView.bounds.maxX ~= fromX, abs(fromX - center.x) > 1 {
                // Match the tab marker's CSS transform. Keep the slide alive
                // through a short tap, but let a drag take over immediately.
                let slide = CABasicAnimation(keyPath: "position.x")
                slide.fromValue = fromX
                slide.toValue = center.x
                slide.duration = 0.16
                slide.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                overlay.layer.add(slide, forKey: "tabSlide")
                slideEnds = CACurrentMediaTime() + slide.duration
            }
            glass.transform = CGAffineTransform(scaleX: 0.85, y: 0.85)
            UIView.animate(withDuration: 0.16, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0) {
                if !isTab { glass.effect = material }
                glass.transform = .identity
            }
            // A disrupted web process can miss pointerup.
            DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak overlay] in
                overlay?.removeFromSuperview()
            }
        case "move":
            guard let x = data["x"] as? Double, let tabHost, (0...webView.bounds.width).contains(x * scale) else { return }
            tabHost.layer.removeAnimation(forKey: "tabSlide")
            slideEnds = 0
            tabHost.center.x = x * scale
        case "hide":
            guard let glass = lens else { return }
            let overlay = tabHost ?? glass
            let delay = max(0.04, slideEnds - CACurrentMediaTime())
            UIView.animate(withDuration: 0.14, delay: delay, options: [.beginFromCurrentState, .curveEaseOut]) {
                glass.transform = CGAffineTransform(scaleX: 0.92, y: 0.92)
                glass.effect = nil
            } completion: { _ in
                overlay.removeFromSuperview()
            }
        default: break
        }
    }

    func reset() {
        slideEnds = 0
        (tabHost ?? lens)?.removeFromSuperview()
        tabHost = nil
        lens = nil
    }
}

// Continue the launch storyboard's centered mark until the first screen is
// drawn. A first visit fades into the welcome page as soon as it reports
// welcomeShown. Returning visits slide into the app when it reports ready.
class KunThaiBridgeViewController: CAPBridgeViewController {
    private static let checkLaunchAfter: TimeInterval = 8
    private static let offerRetryAfter: TimeInterval = 30
    private static let collapseDuration: TimeInterval = 0.42
    // Back after a long time in the background (the web app's one setting,
    // LONG_AWAY_MINUTES in src/Backend/services/dashboardResume.js, saved
    // here by setLongAway; 30 minutes until it has been): the logo shows at
    // once and KunThai starts fresh under it, once, then the logo slides away
    // (TikTok / Facebook style). Shorter breaks carry straight on, no logo,
    // unless iOS cleared the page meanwhile (see viewDidLoad).
    static let longAwayMinutesKey = "KunThaiLongAwayMinutes"
    // A live trip or Area View navigation: no restart and no logo.
    static let longAwayHeldKey = "KunThaiLongAwayHeld"
    private static var longAwayAfter: TimeInterval {
        let minutes = UserDefaults.standard.double(forKey: longAwayMinutesKey)
        return (minutes > 0 ? minutes : 30) * 60
    }
    private static var longAwayHeld: Bool {
        UserDefaults.standard.bool(forKey: longAwayHeldKey)
    }
    private var enteredBackgroundAt: Date?
    static let webReadyNotification = Notification.Name("KunThaiWebReady")
    static let appearanceNotification = Notification.Name("KunThaiAppearance")
    static let signedInKey = "KunThaiSignedIn"
    static let returningKey = "KunThaiReturning"
    // KunThai's own Appearance choice ("dark" / "light"), saved by the web app
    // (KunThaiLaunchPlugin.setAppearance). Unset: follow the phone.
    static let appearanceKey = "KunThaiAppearance"

    private var splashView: KunThaiLaunchCover?
    private var webReady = false
    private var recoveryID: UUID?
    private var retryButton: UIButton?
    private var chatScrollObservation: NSKeyValueObservation?
    private var chatKeyboardActive = false
    private var keyboardCovered: CGFloat = 0
    private let homeGlass = HomeGlass()

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(KunThaiAppleSignInPlugin())
        bridge?.registerPluginInstance(KunThaiFacebookLoginPlugin())
        bridge?.registerPluginInstance(KunThaiStoreKitPlugin())
        bridge?.registerPluginInstance(KunThaiVideoPlugin())
        bridge?.registerPluginInstance(KunThaiLaunchPlugin())
        bridge?.registerPluginInstance(KunThaiLocationAccuracyPlugin())
        bridge?.registerPluginInstance(KunThaiPhotosPlugin())
        bridge?.registerPluginInstance(KunThaiContactsPlugin())
        bridge?.registerPluginInstance(KunThaiPushPlugin())
        bridge?.registerPluginInstance(KunThaiShortcutsPlugin())
        // Capacitor's notification router is the delegate by now; push
        // answer buttons stay with KunThaiPushActions, the rest goes on to it.
        KunThaiPushActions.shared.adopt(bridge?.notificationRouter)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // The app's own background behind the splash as it slides away.
        // A new user's cover fades into the welcome screen's dark green.
        // The app sets its own as soon as it has loaded (setAppearance).
        let appBackground = Self.returningUser ? Self.appBackground : KunThaiLaunchCover.plainBackground
        view.backgroundColor = appBackground
        webView?.backgroundColor = appBackground
        webView?.scrollView.backgroundColor = appBackground
        // The cover is the launch screen again, logo included, so the logo
        // is on screen from the first frame and nothing fades in.
        showSplash()

        // KunThai's own picker for photos and videos (see KunThaiMediaPickCoordinator).
        if let webView {
            if #available(iOS 26.0, *) {
                webView.configuration.userContentController.add(homeGlass, name: "kunthaiGlass")
            }
            mediaPickCoordinator.install(webView: webView, presenter: self)
        }

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(appWillEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(appDidEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(appWillResignActive), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(appDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(memoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        // iOS clears the page of an app in the background to free memory, often
        // well before a long absence; Capacitor then loads it again. That is a
        // start like any other, so the logo covers it: without it the screen
        // stayed empty for 3 to 6 seconds (an iPhone 13, 2026-12-25).
        if let webView, let original = webView.navigationDelegate {
            let proxy = KunThaiNavigationProxy(target: original) { [weak self] in
                guard let self else { return }
                self.webReady = false
                self.noteNative("webcontent-terminated")
                self.showSplash()
                self.scheduleLaunchRecovery()
            }
            navigationProxy = proxy
            webView.navigationDelegate = proxy
        }
        center.addObserver(self, selector: #selector(webDidBecomeReady(_:)), name: Self.webReadyNotification, object: nil)
        center.addObserver(self, selector: #selector(appearanceDidChange), name: Self.appearanceNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardWillChangeFrame(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }

    deinit {
        chatScrollObservation?.invalidate()
        NotificationCenter.default.removeObserver(self)
    }

    private static var memberSignedIn: Bool {
        UserDefaults.standard.bool(forKey: signedInKey)
    }

    // Returning visits wait for the main screen; first visits use welcomeShown.
    private static var returningUser: Bool {
        memberSignedIn || UserDefaults.standard.bool(forKey: returningKey)
    }

    private static let darkBackground = UIColor(red: 0.008, green: 0.024, blue: 0.09, alpha: 1)
    private static let lightBackground = UIColor(red: 0.945, green: 0.961, blue: 0.976, alpha: 1)

    // Behind the page (seen wherever WebKit has not painted yet, e.g. a frame
    // of a screen switch) and behind the splash: KunThai's own Appearance
    // choice when the web app has reported one, so a dark KunThai on a phone
    // in light mode never shows light; otherwise the phone's style.
    private static var appBackground: UIColor {
        switch UserDefaults.standard.string(forKey: appearanceKey) {
        case "dark": return darkBackground
        case "light": return lightBackground
        default:
            return UIColor { traits in
                traits.userInterfaceStyle == .dark ? darkBackground : lightBackground
            }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Seen below the page while the keyboard is still rising (the page
        // makes room for it as it starts): the app's colour, not black.
        view.window?.backgroundColor = Self.appBackground
    }

    // The keyboard plugin (resize "native") shrinks the page only after the
    // keyboard has finished rising, plus 0.2 s: the keyboard first slid over
    // the message box, then the whole conversation jumped up. The page makes
    // room as the keyboard starts instead, in one step. The plugin's own late
    // resize then finds the same size and changes nothing. On hide the
    // plugin already gives the room back at once; this does the same.
    @objc private func keyboardWillChangeFrame(_ notification: Notification) {
        guard UIDevice.current.userInterfaceIdiom == .phone,
              let webView, let window = webView.window,
              let endFrame = (notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
        else { return }
        let keyboardInWindow = window.convert(endFrame, from: window.screen.coordinateSpace)
        keyboardCovered = max(0, window.bounds.maxY - keyboardInWindow.minY)
        if !chatKeyboardActive { applyKeyboardCovered() }
    }

    private func applyKeyboardCovered() {
        guard let webView, let window = webView.window else { return }
        let current = webView.frame
        let height = window.bounds.height - current.origin.y - keyboardCovered
        guard height > 0, abs(current.height - height) >= 1 else { return }
        webView.frame = CGRect(x: current.origin.x, y: current.origin.y, width: window.bounds.width - current.origin.x, height: height)
    }

    // While a chat is open the page keeps its full height and the web app moves
    // the message box with the keyboard (chatKeyboardGlide.js). WebKit may still
    // try to pan the page to show the field, so the page is held where it is.
    func setChatKeyboard(active: Bool) {
        guard chatKeyboardActive != active else { return }
        chatKeyboardActive = active
        chatScrollObservation?.invalidate()
        chatScrollObservation = nil
        guard active else {
            applyKeyboardCovered()
            return
        }
        guard let scrollView = webView?.scrollView else { return }
        // A chat can open while the page is still sized for a keyboard.
        if keyboardCovered > 0 {
            keyboardCovered = 0
            applyKeyboardCovered()
        }
        let held = scrollView.contentOffset
        chatScrollObservation = scrollView.observe(\.contentOffset, options: [.new]) { scrollView, _ in
            guard abs(scrollView.contentOffset.y - held.y) > 0.5 else { return }
            scrollView.contentOffset = held
        }
    }

    @objc private func appearanceDidChange() {
        let appBackground = Self.appBackground
        view.window?.backgroundColor = appBackground
        view.backgroundColor = appBackground
        webView?.backgroundColor = appBackground
        webView?.scrollView.backgroundColor = appBackground
        // The cover keeps the launch screen's own colours in either mode.
    }

    // Locking the phone (or leaving KunThai) lets go of video and audio at
    // once, so iOS shows no "Now Playing" card on the lock screen, like
    // TikTok and Reels. This comes before the page learns it is hidden; the
    // page does the same on its own as a backup (singleMediaPlayback.js).
    @objc private func appWillResignActive() {
        homeGlass.reset()
        // Time spent locked or in another app is not a launch failure.
        cancelLaunchRecovery()
        webView?.evaluateJavaScript("window.__ktReleaseMedia ? window.__ktReleaseMedia() : -1") { result, error in
            print("[kt-native] resign-active: released \(result ?? "nil") media\(error == nil ? "" : " (error \(error!.localizedDescription))")")
        }
        // The page letting go of its media (above) still left the lock
        // screen's "KunThai" player card up most of the time. Suspending the
        // web view's media is iOS's own switch for this: nothing in the page
        // can play or hold a media session until it is lifted, so there is no
        // card to show. Lifted again in appDidBecomeActive.
        if #available(iOS 15.0, *) {
            webView?.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        }
    }

    @objc private func memoryWarning() {
        noteNative("memory-warning")
    }

    // Native events for the page's reload log (lifecycleAudit.js); kept until
    // the page can take them, since after a crash there is no page yet.
    private let mediaPickCoordinator = KunThaiMediaPickCoordinator()
    private var pendingNativeNotes: [String] = []
    private var navigationProxy: KunThaiNavigationProxy?

    private func noteNative(_ kind: String) {
        print("[kt-native] \(kind)")
        let stamp = ISO8601DateFormatter().string(from: Date())
        pendingNativeNotes.append("\(kind) at \(stamp)")
        flushNativeNotes()
    }

    private func flushNativeNotes() {
        guard webReady, let webView, !pendingNativeNotes.isEmpty else { return }
        let notes = pendingNativeNotes
        pendingNativeNotes = []
        for note in notes {
            let quoted = note.replacingOccurrences(of: "'", with: "")
            webView.evaluateJavaScript("window.__ktNativeLifecycle && window.__ktNativeLifecycle('\(quoted)')", completionHandler: nil)
        }
    }

    @objc private func appDidBecomeActive() {
        if !webReady { scheduleLaunchRecovery() }
        let restore = { [weak self] in
            _ = self?.webView?.evaluateJavaScript("window.__ktRestoreMedia && window.__ktRestoreMedia()", completionHandler: nil)
        }
        // Media is allowed again first, then the page brings its clips back.
        if #available(iOS 15.0, *), let webView {
            webView.setAllMediaPlaybackSuspended(false) { restore() }
        } else {
            restore()
        }
    }

    @objc private func appDidEnterBackground() {
        if enteredBackgroundAt == nil { enteredBackgroundAt = Date() }
    }

    @objc private func appWillEnterForeground() {
        guard let leftAt = enteredBackgroundAt else { return }
        enteredBackgroundAt = nil
        // A healthy page needs no probe on resume. A failed JavaScript call
        // while WebKit wakes up used to force a reload even on a short break.
        guard Date().timeIntervalSince(leftAt) >= Self.longAwayAfter,
              Self.memberSignedIn, !Self.longAwayHeld, let webView else { return }

        showSplash()
        // A cold launch or Capacitor recovery already has a first frame due.
        guard webReady else { return }
        restartAfterLongAway(webView)
    }

    private func restartAfterLongAway(_ webView: WKWebView) {
        webReady = false
        let cover = splashView
        // A missing hook or a failed call can mean WebKit is replacing the
        // document. Let that navigation finish without a second reload.
        webView.evaluateJavaScript("window.__ktLongAwayRestart?.()") { [weak self, weak cover] result, _ in
            guard let self, let cover, self.splashView === cover,
                  result as? String == "held" else { return }
            // A trip started just now: carry on where it was.
            self.webReady = true
            self.hideSplash()
        }
    }

    @objc private func webDidBecomeReady(_ note: Notification) {
        webReady = true
        flushNativeNotes()
        hideSplash()
    }

    // The welcome screen can be visible before the rest of the app is ready.
    // A returning user's logo too: the welcome on screen means KunThai's
    // storage was cleared, and the logo should not wait for the main screen.
    func welcomeDidShow() {
        hideSplash()
    }

    private func showSplash() {
        guard splashView == nil, let host = view else { return }
        let cover = KunThaiLaunchCover(frame: host.bounds, isFirstVisit: !Self.returningUser)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        // Over the whole window once there is one (see attachSplashToWindow).
        if let window = host.window {
            cover.frame = window.bounds
            window.addSubview(cover)
        } else {
            host.addSubview(cover)
        }
        splashView = cover
        setNeedsStatusBarAppearanceUpdate()

        scheduleLaunchRecovery()
    }

    private func scheduleLaunchRecovery() {
        guard UIApplication.shared.applicationState == .active, retryButton == nil else { return }
        let id = UUID()
        recoveryID = id
        // A lost bridge reply can leave an already drawn page behind the mark.
        // Check once after a slow start. Elapsed time alone says nothing about
        // whether WebKit has presented a frame.
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.checkLaunchAfter) { [weak self] in
            guard let self, self.recoveryID == id, let webView = self.webView else { return }
            webView.callAsyncJavaScript("""
                function hasPage() {
                    if (window.__ktReady === true) return true;
                    if (document.querySelector('.kt-intro-boot .kt-intro')) return true;
                    // Public routes and the React error screen do not send app ready.
                    const root = document.getElementById('root');
                    return Array.from(root?.children || []).some(element => {
                        if (element.matches('.kt-launch,[aria-busy="true"]')) return false;
                        const box = element.getBoundingClientRect();
                        return box.width > 0 && box.height > 0 &&
                            !!(element.innerText?.trim() || element.querySelector('img,svg,canvas,video'));
                    });
                }
                if (!hasPage()) {
                    await new Promise(done => {
                        const observer = new MutationObserver(() => {
                            if (hasPage()) { observer.disconnect(); done(); }
                        });
                        observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
                    });
                }
                await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
                // A new user's welcome opening plays as the cover lifts.
                window.__ktBootIntro?.play?.();
                return hasPage();
                """, arguments: [:], in: nil, in: .page) { [weak self] result in
                guard let self, self.recoveryID == id,
                      case .success(let ready) = result, (ready as? Bool) == true else { return }
                self.webReady = true
                self.flushNativeNotes()
                self.hideSplash()
            }
        }
        // A failed navigation can have neither a displayed page nor a working
        // JS bridge. Let the user retry from native UI even in that case.
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.offerRetryAfter) { [weak self] in
            guard let self, self.recoveryID == id else { return }
            self.offerRetry()
        }
    }

    // Only a stalled foreground launch gets a text action. Never draw a
    // reload icon or replay the logo on a manual retry.
    private func offerRetry() {
        guard let host = splashView ?? view else { return }
        let button = UIButton(type: .system)
        button.setTitle(NSLocalizedString("Try Again", comment: "Retry a stalled app launch"), for: .normal)
        if splashView != nil { button.tintColor = .white }
        button.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.retryButton?.removeFromSuperview()
            self.retryButton = nil
            self.scheduleLaunchRecovery()
            self.loadWebView()
        }, for: .touchUpInside)
        button.translatesAutoresizingMaskIntoConstraints = false
        host.isUserInteractionEnabled = true
        host.addSubview(button)
        NSLayoutConstraint.activate([
            button.centerXAnchor.constraint(equalTo: host.centerXAnchor),
            button.centerYAnchor.constraint(equalTo: host.centerYAnchor, constant: splashView == nil ? 0 : 106),
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])
        retryButton = button
    }

    // In Capacitor the view controller's view is the web view itself, which
    // the status bar plugin later moves down below the status bar: a cover
    // inside it moved and shrank with it, so the logo jumped. On the window
    // it stays exactly where the launch screen drew it.
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        attachSplashToWindow()
    }

    private func attachSplashToWindow() {
        guard let cover = splashView, let window = view.window, cover.superview !== window else { return }
        cover.removeFromSuperview()
        cover.frame = window.bounds
        window.addSubview(cover)
    }

    // Light status bar text on the cover's dark green, as on the launch
    // screen (Info.plist UIStatusBarStyle).
    override var preferredStatusBarStyle: UIStatusBarStyle {
        splashView != nil ? .lightContent : super.preferredStatusBarStyle
    }

    private func cancelLaunchRecovery() {
        recoveryID = nil
        retryButton?.removeFromSuperview()
        retryButton = nil
    }

    private func hideSplash() {
        cancelLaunchRecovery()
        guard let cover = splashView else { return }
        splashView = nil
        setNeedsStatusBarAppearanceUpdate()
        if cover.isFirstVisit {
            UIView.animate(withDuration: 0.18, delay: 0, options: [.curveEaseOut, .beginFromCurrentState], animations: {
                cover.alpha = 0
            }, completion: { _ in
                cover.removeFromSuperview()
            })
            return
        }
        // The splash slides down into the app's first frame (same as Android).
        UIView.animate(withDuration: Self.collapseDuration, delay: 0, options: [.curveEaseIn, .beginFromCurrentState], animations: {
            cover.transform = CGAffineTransform(translationX: 0, y: cover.bounds.height)
        }, completion: { _ in
            cover.removeFromSuperview()
        })
    }
}

// Continues the launch screen (LaunchScreen.storyboard) pixel for pixel: the
// welcome screen's gradient, the logo in the middle and "FROM KAFT" at the
// bottom, all in exactly the same place, for every user. A new user's cover
// fades into the welcome opening (WelcomeIntro.css "is-start"); a returning
// user's slides down into the app.
final class KunThaiLaunchCover: UIView {
    // The launch screen's colour, #08342B.
    static let plainBackground = UIColor(red: 8 / 255, green: 52 / 255, blue: 43 / 255, alpha: 1)
    let isFirstVisit: Bool

    init(frame: CGRect, isFirstVisit: Bool) {
        self.isFirstVisit = isFirstVisit
        super.init(frame: frame)
        isUserInteractionEnabled = false

        backgroundColor = Self.plainBackground
        let gradient = UIImageView(image: UIImage(named: "LaunchGradient"))
        gradient.contentMode = .scaleToFill
        gradient.frame = bounds
        gradient.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(gradient)

        // 16pt above the safe area, as on the launch screen and the welcome
        // screen (.kt-intro__credit).
        let credit = UIImageView(image: UIImage(named: "KunThaiCredit"))
        credit.translatesAutoresizingMaskIntoConstraints = false
        addSubview(credit)
        NSLayoutConstraint.activate([
            credit.widthAnchor.constraint(equalToConstant: 84),
            credit.heightAnchor.constraint(equalToConstant: 16),
            credit.centerXAnchor.constraint(equalTo: centerXAnchor),
            credit.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -16),
        ])

        // 136pt, centred on the whole screen (not the safe area), as on the
        // launch screen.
        let mark = UIImageView(image: UIImage(named: "Splash"))
        mark.contentMode = .scaleAspectFit
        mark.translatesAutoresizingMaskIntoConstraints = false
        addSubview(mark)
        NSLayoutConstraint.activate([
            mark.widthAnchor.constraint(equalToConstant: 136),
            mark.heightAnchor.constraint(equalToConstant: 136),
            mark.centerXAnchor.constraint(equalTo: centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: centerYAnchor)
        ])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }
}

// The web app reports that it has drawn its first screen
// (src/Backend/services/nativeLaunch.js); the splash may then leave.
@objc(KunThaiLaunchPlugin)
public class KunThaiLaunchPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KunThaiLaunchPlugin"
    public let jsName = "KunThaiLaunch"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "ready", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "welcomeShown", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSignedIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLongAway", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setReturning", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAppearance", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setChatKeyboard", returnType: CAPPluginReturnPromise),
    ]

    @objc func setChatKeyboard(_ call: CAPPluginCall) {
        let active = call.getBool("active") ?? false
        DispatchQueue.main.async { [weak self] in
            (self?.bridge?.viewController as? KunThaiBridgeViewController)?.setChatKeyboard(active: active)
            call.resolve()
        }
    }

    @objc func ready(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: KunThaiBridgeViewController.webReadyNotification, object: nil)
        }
        call.resolve()
    }

    // A first visit: the start page has drawn the welcome screen's opening
    // (src/components/welcome/welcomeIntroBoot.js) before the app has loaded.
    // Answers once the native cover has started leaving.
    @objc func welcomeShown(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            (self?.bridge?.viewController as? KunThaiBridgeViewController)?.welcomeDidShow()
            call.resolve()
        }
    }

    // Read at the next start to choose the handoff to the welcome or main screen.
    @objc func setReturning(_ call: CAPPluginCall) {
        UserDefaults.standard.set(call.getBool("returning") ?? false, forKey: KunThaiBridgeViewController.returningKey)
        call.resolve()
    }

    // A signed-in member: the logo splash at the next start and when the app
    // resumes after a long absence.
    @objc func setSignedIn(_ call: CAPPluginCall) {
        UserDefaults.standard.set(call.getBool("signedIn") ?? false, forKey: KunThaiBridgeViewController.signedInKey)
        call.resolve()
    }

    // How many minutes away count as a long time, and whether a live trip or
    // navigation holds the long-away restart off (longAwayRestart.js).
    @objc func setLongAway(_ call: CAPPluginCall) {
        let minutes = call.getDouble("afterMinutes") ?? 30
        UserDefaults.standard.set(minutes > 0 ? minutes : 30, forKey: KunThaiBridgeViewController.longAwayMinutesKey)
        UserDefaults.standard.set(call.getBool("held") ?? false, forKey: KunThaiBridgeViewController.longAwayHeldKey)
        call.resolve()
    }

    // KunThai's Appearance (dark or light, already resolved from "System"):
    // the native background behind the page follows it now and at the next
    // start.
    @objc func setAppearance(_ call: CAPPluginCall) {
        let dark = call.getBool("dark") ?? false
        UserDefaults.standard.set(dark ? "dark" : "light", forKey: KunThaiBridgeViewController.appearanceKey)
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: KunThaiBridgeViewController.appearanceNotification, object: nil)
        }
        call.resolve()
    }
}

// Forwards everything to Capacitor's own navigation delegate and reports when
// iOS ends the page's WebContent process.
final class KunThaiNavigationProxy: NSObject, WKNavigationDelegate {
    private weak var target: WKNavigationDelegate?
    private let onTerminate: () -> Void

    init(target: WKNavigationDelegate, onTerminate: @escaping () -> Void) {
        self.target = target
        self.onTerminate = onTerminate
    }

    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (target?.responds(to: aSelector) ?? false)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        target?.responds(to: aSelector) == true ? target : nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        onTerminate()
        target?.webViewWebContentProcessDidTerminate?(webView)
    }
}

// Saves a photo from the app (long-press "Save image") straight to the
// phone's Photos. Asks once for add-only access (NSPhotoLibraryAddUsageDescription).
@objc(KunThaiPhotosPlugin)
public class KunThaiPhotosPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KunThaiPhotosPlugin"
    public let jsName = "KunThaiPhotos"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveImage", returnType: CAPPluginReturnPromise),
    ]

    @objc func saveImage(_ call: CAPPluginCall) {
        guard let base64 = call.getString("data"), let data = Data(base64Encoded: base64), !data.isEmpty else {
            call.reject("No photo to save.", "NO_DATA")
            return
        }
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                call.reject("Photos access is off for KunThai.", "PHOTOS_DENIED")
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
            }) { saved, error in
                if saved {
                    call.resolve(["saved": true])
                } else {
                    call.reject(error?.localizedDescription ?? "The photo could not be saved.", "SAVE_FAILED")
                }
            }
        }
    }
}

// Videos picked through KunThai's own picker, kept as files in the app.
// KunThaiVideoPlugin.usePicked finds the one the page is about to prepare, so
// it is read where it is instead of being copied through the page in pieces.
final class KunThaiPickedVideos {
    static let shared = KunThaiPickedVideos()
    private let lock = NSLock()
    private var urls: [URL] = []

    static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("kt-picked", isDirectory: true)
    }

    func add(_ url: URL) {
        lock.lock(); defer { lock.unlock() }
        urls.append(url)
        if urls.count > 12 { urls.removeFirst(urls.count - 12) }
    }

    /// The picked file the page's File stands for (same name and size).
    func find(name: String, size: Int64) -> URL? {
        lock.lock(); defer { lock.unlock() }
        return urls.last { url in
            guard url.lastPathComponent == name else { return false }
            let bytes = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value ?? -1
            return bytes == size
        }
    }

    /// Picks from an earlier day are no longer in use.
    static func removeOld() {
        let manager = FileManager.default
        guard let items = try? manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let limit = Date().addingTimeInterval(-24 * 3600)
        for item in items {
            let changed = (try? item.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date.distantPast
            if changed < limit { try? manager.removeItem(at: item) }
        }
    }
}

// KunThai's own picker for every upload button.
//
// The web view's standard picker stops on a review screen after each tap
// ("1 Photo Selected, Location Included, Options") and converts every video
// before handing it over, at about the speed the video plays. Here one photo
// or video is added on the tap itself, and a video comes exactly as it is on
// the phone (an instant copy); KunThai's own converter then prepares only the
// part that is posted.
//
// The page says an upload button was tapped and what it takes (script message
// "ktMediaPick", sent by nativeMediaPicker.js; imageSelection.js adds how many
// photos still fit). Only then, and only for that one request, this object
// answers the web view's "choose a file" request (iOS 18.4 and later). On
// older iOS nothing changes.
final class KunThaiMediaPickCoordinator: NSObject, WKScriptMessageHandler, WKUIDelegate,
    PHPickerViewControllerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate, UIDocumentPickerDelegate {
    private weak var webView: WKWebView?
    private weak var presenter: UIViewController?
    private weak var originalDelegate: WKUIDelegate?
    private var takesPhotos = true
    private var takesVideos = false
    /// How many can be picked; 0 is no limit.
    private var limit = 1
    private var fileTypes: [UTType] = []
    private var armed = false
    private var disarmWork: DispatchWorkItem?
    private var completion: (([URL]?) -> Void)?
    private var labels: [String: String] = [:]
    private var busyView: UIView?
    private var busyWork: DispatchWorkItem?

    func install(webView: WKWebView, presenter: UIViewController) {
        self.webView = webView
        self.presenter = presenter
        webView.configuration.userContentController.add(self, name: "ktMediaPick")
        DispatchQueue.global(qos: .utility).async { KunThaiPickedVideos.removeOld() }
    }

    // MARK: Arming for one request

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard #available(iOS 18.4, *), let webView, completion == nil,
              let body = message.body as? [String: Any] else { return }
        if let photos = body["photos"] as? Bool { takesPhotos = photos }
        if let videos = body["videos"] as? Bool { takesVideos = videos }
        if let sent = body["limit"] as? Int { limit = max(0, sent) }
        if let sent = body["fileTypes"] as? [String] { fileTypes = Self.contentTypes(sent) }
        if let sent = body["labels"] as? [String: String] { labels = sent }
        if !armed {
            originalDelegate = webView.uiDelegate
            armed = true
            // The web view asks its delegate which requests it answers at the
            // moment the delegate is set.
            webView.uiDelegate = self
        }
        // No file request followed (the tap was cancelled): step aside again.
        disarmWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.completion == nil else { return }
            self.disarm()
        }
        disarmWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: work)
    }

    /// The button's own list ("image/*", "application/pdf", ".pdf") as the
    /// types "Choose File" offers; a button that names none takes any file.
    private static func contentTypes(_ accepts: [String]) -> [UTType] {
        let types: [UTType] = accepts.compactMap { accept in
            if accept == "image/*" { return .image }
            if accept == "video/*" { return .movie }
            if accept.hasPrefix(".") { return UTType(filenameExtension: String(accept.dropFirst())) }
            return UTType(mimeType: accept)
        }
        return types.isEmpty ? [.item] : types
    }

    private func disarm() {
        disarmWork?.cancel()
        disarmWork = nil
        guard armed else { return }
        armed = false
        webView?.uiDelegate = originalDelegate
    }

    // Everything else the web view asks goes to Capacitor's own delegate.
    override func responds(to aSelector: Selector!) -> Bool {
        if super.responds(to: aSelector) { return true }
        return (originalDelegate as? NSObject)?.responds(to: aSelector) ?? false
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        originalDelegate
    }

    // MARK: The file request

    @available(iOS 18.4, *)
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
        disarmWork?.cancel()
        guard let presenter else {
            completionHandler(nil)
            disarm()
            return
        }
        completion = { urls in completionHandler(urls) }

        let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: labels["library"] ?? "Photo Library", style: .default) { [weak self] _ in self?.openLibrary() })
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
            sheet.addAction(UIAlertAction(title: labels["camera"] ?? "Camera", style: .default) { [weak self] _ in self?.openCamera() })
        }
        sheet.addAction(UIAlertAction(title: labels["files"] ?? "Choose File", style: .default) { [weak self] _ in self?.openFiles() })
        sheet.addAction(UIAlertAction(title: labels["cancel"] ?? "Cancel", style: .cancel) { [weak self] _ in self?.finish(nil) })
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY - 80, width: 1, height: 1)
        }
        presenter.present(sheet, animated: true)
    }

    private func finish(_ urls: [URL]?) {
        DispatchQueue.main.async {
            self.busyWork?.cancel()
            self.busyWork = nil
            self.busyView?.removeFromSuperview()
            self.busyView = nil
            let done = self.completion
            self.completion = nil
            done?(urls?.isEmpty == false ? urls : nil)
            self.disarm()
        }
    }

    /// A photo is ready almost at once: the spinner is only for one that has
    /// to come from iCloud first, or a long video.
    private func showBusySoon() {
        busyWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.showBusy() }
        busyWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: work)
    }

    private func showBusy() {
        guard let host = presenter?.view, busyView == nil else { return }
        let cover = UIView(frame: host.bounds)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.backgroundColor = UIColor.black.withAlphaComponent(0.35)
        let spinner = UIActivityIndicatorView(style: .large)
        spinner.color = .white
        spinner.center = CGPoint(x: cover.bounds.midX, y: cover.bounds.midY)
        spinner.autoresizingMask = [.flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin]
        spinner.startAnimating()
        cover.addSubview(spinner)
        host.addSubview(cover)
        busyView = cover
    }

    /// Keeps `source` as a file of KunThai's own, under its own name (the
    /// page sees that name). On the phone's disk this copy is instant.
    private func keep(_ source: URL, suggestedName: String?, video: Bool) -> URL? {
        let manager = FileManager.default
        let folder = KunThaiPickedVideos.folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            let ext = source.pathExtension.isEmpty ? (video ? "mov" : "jpg") : source.pathExtension
            var base = (suggestedName ?? source.deletingPathExtension().lastPathComponent)
                .replacingOccurrences(of: "/", with: "-")
            if base.isEmpty { base = video ? "video" : "photo" }
            if (base as NSString).pathExtension.lowercased() == ext.lowercased() {
                base = (base as NSString).deletingPathExtension
            }
            // Other phones cannot show the iPhone's own photo format.
            if !video, ["heic", "heif"].contains(ext.lowercased()) {
                let target = folder.appendingPathComponent("\(base).jpg")
                if Self.writeJpeg(from: source, to: target) { return target }
            }
            let target = folder.appendingPathComponent("\(base).\(ext)")
            try manager.copyItem(at: source, to: target)
            if video { KunThaiPickedVideos.shared.add(target) }
            return target
        } catch {
            print("[kt-native] media pick: could not keep the file (\(error.localizedDescription))")
            return nil
        }
    }

    private static func writeJpeg(from source: URL, to target: URL) -> Bool {
        guard let image = CGImageSourceCreateWithURL(source as CFURL, nil),
              let destination = CGImageDestinationCreateWithURL(target as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return false }
        let options: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.92]
        CGImageDestinationAddImageFromSource(destination, image, 0, options as CFDictionary)
        return CGImageDestinationFinalize(destination)
    }

    // MARK: Photo library

    private func openLibrary() {
        var configuration = PHPickerConfiguration()
        configuration.filter = takesPhotos && takesVideos ? .any(of: [.images, .videos]) : takesVideos ? .videos : .images
        // One: the tap itself picks it, with nothing to confirm.
        configuration.selectionLimit = limit
        // Several photos: each one picked shows its number (1, 2, 3...) up
        // to the last one that fits, and they come back in that order.
        if limit != 1 {
            configuration.selection = .ordered
        }
        // No review strip ("1 Photo Selected, Location Included, Options").
        if #available(iOS 17, *) {
            configuration.disabledCapabilities = [.stagingArea]
        }
        // A video as it is, not a converted copy: this is what makes the
        // pick instant. Photos alone come as JPEG, which every phone shows.
        configuration.preferredAssetRepresentationMode = takesVideos ? .current : .compatible
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        presenter?.present(picker, animated: true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard !results.isEmpty else {
            finish(nil)
            return
        }
        showBusySoon()
        load(limit > 0 ? results.prefix(limit) : results[...], kept: [])
    }

    // Read one provider at a time to preserve order and bound peak memory.
    private func load(_ results: ArraySlice<PHPickerResult>, kept: [URL]) {
        guard let provider = results.first?.itemProvider else {
            finish(kept)
            return
        }
        let isPhoto = takesPhotos && provider.hasItemConformingToTypeIdentifier(UTType.image.identifier)
        let type = isPhoto ? UTType.image : UTType.movie
        let suggested = provider.suggestedName
        provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { [weak self] source, error in
            // `source` is only good inside this block.
            guard let self else { return }
            var next = kept
            if let source, let file = self.keep(source, suggestedName: suggested, video: !isPhoto) {
                next.append(file)
            } else {
                print("[kt-native] media pick: not loaded (\(error?.localizedDescription ?? "no file"))")
            }
            self.load(results.dropFirst(), kept: next)
        }
    }

    // MARK: Camera

    private func openCamera() {
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        camera.mediaTypes = (takesPhotos ? [UTType.image.identifier] : []) + (takesVideos ? [UTType.movie.identifier] : [])
        camera.cameraCaptureMode = takesPhotos ? .photo : .video
        if takesVideos { camera.videoQuality = .typeHigh }
        camera.delegate = self
        presenter?.present(camera, animated: true)
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        if let url = info[.mediaURL] as? URL {
            finish(keep(url, suggestedName: nil, video: true).map { [$0] })
            return
        }
        guard let photo = info[.originalImage] as? UIImage else {
            finish(nil)
            return
        }
        showBusySoon()
        DispatchQueue.global(qos: .userInitiated).async {
            let folder = KunThaiPickedVideos.folder
            let target = folder.appendingPathComponent(UUID().uuidString + ".jpg")
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                guard let data = photo.jpegData(compressionQuality: 0.95) else { self.finish(nil); return }
                try data.write(to: target)
                self.finish([target])
            } catch { self.finish(nil) }
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        finish(nil)
    }

    // MARK: Files

    private func openFiles() {
        let files = UIDocumentPickerViewController(forOpeningContentTypes: fileTypes.isEmpty ? [.item] : fileTypes, asCopy: true)
        files.allowsMultipleSelection = limit != 1
        files.delegate = self
        presenter?.present(files, animated: true)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let picked = limit > 0 ? Array(urls.prefix(limit)) : urls
        finish(picked.compactMap { url in
            let type = UTType(filenameExtension: url.pathExtension)
            if type?.conforms(to: .movie) == true { return keep(url, suggestedName: nil, video: true) }
            if type?.conforms(to: .image) == true { return keep(url, suggestedName: nil, video: false) }
            return url
        })
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(nil)
    }
}

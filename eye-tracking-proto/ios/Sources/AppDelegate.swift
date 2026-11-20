import UIKit
import os

/// 端末内のログ（Mac とのログ接続が詰まってもアプリが止まらない）
let gazeLog = Logger(subsystem: "jp.itinoseai.jamgaze", category: "gaze")

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UIApplication.shared.isIdleTimerDisabled = true // 計測中に画面が消えないように
        return true
    }

    // iOS 27 からはシーン（UIScene）での起動が必須。画面の用意は SceneDelegate で行う
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        gazeLog.info("[gaze] scene willConnect")
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = GazeViewController()
        window.makeKeyAndVisible()
        self.window = window
        gazeLog.info("[gaze] window visible")
    }
}

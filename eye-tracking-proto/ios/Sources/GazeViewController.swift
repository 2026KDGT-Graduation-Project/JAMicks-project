import ARKit
import UIKit
import WebKit

/// ARKit（TrueDepth カメラ）で視線を計測し、画面には視線計測プロトタイプの Web アプリを表示する。
/// 毎フレーム、両目の視線と「カメラのある面（≒画面の面）」の交点などを Web アプリの window.__arkit(...) に渡す。
/// 映像はこの端末の中だけで処理し、Web アプリに渡すのは数値だけ。
final class GazeViewController: UIViewController, ARSessionDelegate, WKNavigationDelegate {
    private let session = ARSession()
    private var webView: WKWebView!
    private let urlKey = "webAppURL"
    private let defaultURL = "https://yourself-translator-veteran-travis.trycloudflare.com"

    override func viewDidLoad() {
        super.viewDidLoad()
        NSLog("[gaze] viewDidLoad")
        view.backgroundColor = .white

        let config = WKWebViewConfiguration()
        // Web アプリに「ARKit の中で動いている」と知らせる（カメラを自分で開かないように）
        let flag = WKUserScript(source: "window.__NATIVE_ARKIT__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(flag)
        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        view.addSubview(webView)

        session.delegate = self
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        NSLog("[gaze] viewDidAppear supported=\(ARFaceTrackingConfiguration.isSupported)")
        guard ARFaceTrackingConfiguration.isSupported else {
            alert("この iPhone は TrueDepth カメラ（Face ID）に対応していません。")
            return
        }
        let c = ARFaceTrackingConfiguration()
        c.maximumNumberOfTrackedFaces = 1
        c.isLightEstimationEnabled = false
        session.run(c, options: [.resetTracking, .removeExistingAnchors])
        askURLAndLoad()
    }

    override var prefersStatusBarHidden: Bool { true }

    // MARK: - Web アプリの読み込み

    private func askURLAndLoad() {
        let saved = UserDefaults.standard.string(forKey: urlKey) ?? defaultURL
        let a = UIAlertController(title: "Web アプリの URL", message: "Mac で動いている視線計測プロトタイプの URL", preferredStyle: .alert)
        a.addTextField { tf in
            tf.text = saved
            tf.keyboardType = .URL
            tf.autocapitalizationType = .none
            tf.clearButtonMode = .whileEditing
        }
        a.addAction(UIAlertAction(title: "開く", style: .default) { [weak self] _ in
            guard let self, let text = a.textFields?.first?.text, let url = URL(string: text) else { return }
            UserDefaults.standard.set(text, forKey: self.urlKey)
            NSLog("[gaze] load \(text)")
            self.webView.load(URLRequest(url: url))
        })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { NSLog("[gaze] page loaded") }
    private func loadFailed(_ error: Error) {
        NSLog("[gaze] load failed \(error.localizedDescription)")
        let a = UIAlertController(title: "開けませんでした", message: error.localizedDescription, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "URL を入れ直す", style: .default) { [weak self] _ in self?.askURLAndLoad() })
        present(a, animated: true)
    }

    private func alert(_ message: String) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default))
        present(a, animated: true)
    }

    // MARK: - ARKit：毎フレーム

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard let face = frame.anchors.compactMap({ $0 as? ARFaceAnchor }).first, face.isTracked else { return }
        // カメラから見た座標に直す（カメラが原点、カメラの前方が -Z）
        let toCamera = simd_inverse(frame.camera.transform)
        let faceInCam = simd_mul(toCamera, face.transform)
        let head = eulerAngles(faceInCam)
        let pos = faceInCam.columns.3

        func eye(_ eyeTransform: simd_float4x4, blink: ARFaceAnchor.BlendShapeLocation, up: ARFaceAnchor.BlendShapeLocation, down: ARFaceAnchor.BlendShapeLocation) -> [String: Any] {
            let inCam = simd_mul(faceInCam, eyeTransform)
            let p = inCam.columns.3 // 目の位置
            let d = inCam.columns.2 // 視線の向き（目の z 軸。顔の前方＝カメラの方向）
            var hit: Any = NSNull()
            if d.z > 0.05 {
                // 視線の線 p + t·d と、カメラのある面 z = 0 の交点
                let t = -p.z / d.z
                hit = [Double(p.x + t * d.x), Double(p.y + t * d.y)]
            }
            // 顔の中での目の向き（目の z 軸を顔の座標で見たもの）
            let dz = eyeTransform.columns.2
            let shapes = face.blendShapes
            return [
                "yaw": Double(atan2(dz.x, dz.z)),
                "pitch": Double(asin(max(-1, min(1, dz.y)))),
                "hit": hit,
                "blink": shapes[blink]?.doubleValue ?? 0,
                "lookUp": shapes[up]?.doubleValue ?? 0,
                "lookDown": shapes[down]?.doubleValue ?? 0,
            ]
        }

        let message: [String: Any] = [
            "t": frame.timestamp * 1000,
            "head": ["yaw": head.yaw, "pitch": head.pitch, "roll": head.roll, "pos": [Double(pos.x), Double(pos.y), Double(pos.z)]],
            "eyes": [
                "right": eye(face.rightEyeTransform, blink: .eyeBlinkRight, up: .eyeLookUpRight, down: .eyeLookDownRight),
                "left": eye(face.leftEyeTransform, blink: .eyeBlinkLeft, up: .eyeLookUpLeft, down: .eyeLookDownLeft),
            ],
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: message), let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__arkit && window.__arkit(\(json))", completionHandler: nil)
    }

    /// 回転行列から 首振り（yaw）・うなずき（pitch）・首かしげ（roll）。Web 側の headpose.ts と同じ取り方
    private func eulerAngles(_ m: simd_float4x4) -> (yaw: Double, pitch: Double, roll: Double) {
        let r20 = m.columns.0.z, r21 = m.columns.1.z, r22 = m.columns.2.z
        let r10 = m.columns.0.y, r00 = m.columns.0.x
        return (Double(asin(max(-1, min(1, -r20)))), Double(atan2(r21, r22)), Double(atan2(r10, r00)))
    }
}

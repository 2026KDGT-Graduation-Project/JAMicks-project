import ARKit
import UIKit
import os
import WebKit

/// ARKit（TrueDepth カメラ）で視線を計測し、画面には視線計測プロトタイプの Web アプリを表示する。
/// 毎フレーム、両目の視線と「カメラのある面（≒画面の面）」の交点などを Web アプリの window.__arkit(...) に渡す。
/// 映像はこの端末の中だけで処理し、Web アプリに渡すのは数値だけ。
final class GazeViewController: UIViewController, ARSessionDelegate, WKNavigationDelegate {
    private let session = ARSession()
    private var webView: WKWebView!
    // 最初の画面（ポップアップを使わず、普通の画面に URL 入力と「開く」ボタンを置く）
    private let startPanel = UIStackView()
    private let urlField = UITextField()
    private let statusLabel = UILabel()
    private let urlKey = "webAppURL"
    private let defaultURL = "https://yourself-translator-veteran-travis.trycloudflare.com"

    override func viewDidLoad() {
        super.viewDidLoad()
        gazeLog.info("[gaze] viewDidLoad")
        view.backgroundColor = .white

        let config = WKWebViewConfiguration()
        // Web アプリに「ARKit の中で動いている」と知らせる（カメラを自分で開かないように）
        let flag = WKUserScript(source: "window.__NATIVE_ARKIT__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(flag)
        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.isHidden = true // ページを開くまでは最初の画面を見せる
        view.addSubview(webView)

        buildStartPanel()
        session.delegate = self
    }

    private func buildStartPanel() {
        let blue = UIColor(red: 0.11, green: 0.31, blue: 0.85, alpha: 1)
        let title = UILabel()
        title.text = "視線計測ARKit"
        title.font = .boldSystemFont(ofSize: 24)
        title.textColor = blue
        urlField.text = UserDefaults.standard.string(forKey: urlKey) ?? defaultURL
        urlField.borderStyle = .roundedRect
        urlField.keyboardType = .URL
        urlField.autocapitalizationType = .none
        urlField.autocorrectionType = .no
        urlField.font = .systemFont(ofSize: 13)
        let open = UIButton(type: .system)
        open.setTitle("開く", for: .normal)
        open.titleLabel?.font = .boldSystemFont(ofSize: 18)
        open.backgroundColor = blue
        open.setTitleColor(.white, for: .normal)
        open.layer.cornerRadius = 10
        open.heightAnchor.constraint(equalToConstant: 48).isActive = true
        open.addTarget(self, action: #selector(openTapped), for: .touchUpInside)
        statusLabel.text = "ARKit を準備中…"
        statusLabel.textColor = blue
        statusLabel.font = .systemFont(ofSize: 13)
        statusLabel.numberOfLines = 0
        [title, urlField, open, statusLabel].forEach(startPanel.addArrangedSubview)
        startPanel.axis = .vertical
        startPanel.spacing = 16
        startPanel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(startPanel)
        NSLayoutConstraint.activate([
            startPanel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            startPanel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            startPanel.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
    }

    @objc private func openTapped() {
        guard let text = urlField.text?.trimmingCharacters(in: .whitespaces), let url = URL(string: text) else { return }
        UserDefaults.standard.set(text, forKey: urlKey)
        gazeLog.info("[gaze] load \(text, privacy: .public)")
        statusLabel.text = "読み込み中…"
        webView.load(URLRequest(url: url))
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        gazeLog.info("[gaze] viewDidAppear supported=\(ARFaceTrackingConfiguration.isSupported, privacy: .public)")
        guard ARFaceTrackingConfiguration.isSupported else {
            statusLabel.text = "この iPhone は TrueDepth カメラ（Face ID）に対応していません。"
            return
        }
        let c = ARFaceTrackingConfiguration()
        c.maximumNumberOfTrackedFaces = 1
        c.isLightEstimationEnabled = false
        session.run(c, options: [.resetTracking, .removeExistingAnchors])
        statusLabel.text = "ARKit 準備OK。「開く」を押してください"
    }

    override var prefersStatusBarHidden: Bool { true }

    // MARK: - Web アプリの読み込み

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        gazeLog.info("[gaze] page loaded")
        webView.isHidden = false
        startPanel.isHidden = true
    }
    private func loadFailed(_ error: Error) {
        gazeLog.info("[gaze] load failed \(error.localizedDescription, privacy: .public)")
        // 最初の画面に戻して、理由を出す（URL を直して「開く」を押し直せる）
        webView.isHidden = true
        startPanel.isHidden = false
        statusLabel.text = "開けませんでした：\(error.localizedDescription)"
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

import ARKit
import SceneKit
import UIKit
import os
import WebKit

/// ARKit（TrueDepth カメラ）で視線を計測し、画面には視線計測プロトタイプの Web アプリを表示する。
/// 毎フレーム、両目の視線と「カメラのある面（≒画面の面）」の交点などを Web アプリの window.__arkit(...) に渡す。
/// 映像はこの端末の中だけで処理し、Web アプリに渡すのは数値だけ。
final class GazeViewController: UIViewController, ARSessionDelegate, ARSCNViewDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private let session = ARSession()
    private var webView: WKWebView!
    // 最初の画面（ポップアップを使わず、普通の画面に URL 入力と「開く」ボタンを置く）
    private let startPanel = UIStackView()
    private let urlField = UITextField()
    private let statusLabel = UILabel()
    // カメラの小窓（ARKit が見ている映像に、顔のメッシュ・目の位置・視線を重ねる）
    private let preview = UIView()
    private let sceneView = ARSCNView()
    private var previewLarge = false
    private var previewWanted = true
    // Mac のモニター（/monitor）へワイプを送る。Mac でページが開かれているあいだだけ 8 枚/秒、それ以外は 2 秒に 1 回の確認だけ
    private var mirrorTimer: Timer?
    private var mirrorWatching = false
    private var mirrorLastSent = Date.distantPast
    private var mirrorInFlight = 0 // 返事を待っている送信の数（2 つまで同時に送る）
    private let urlKey = "webAppURL.v3" // 一時URLが変わったら .v3 などに上げる
    private let defaultURL = "https://deutsche-configurations-excuse-innovative.trycloudflare.com"

    override func viewDidLoad() {
        super.viewDidLoad()
        gazeLog.info("[gaze] viewDidLoad")
        view.backgroundColor = .white

        let config = WKWebViewConfiguration()
        // Web アプリに「ARKit の中で動いている」と知らせる（カメラを自分で開かないように）
        let flag = WKUserScript(source: "window.__NATIVE_ARKIT__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(flag)
        // Web アプリから「小窓を隠す／出す」を受け取る（キャリブレーション中は隠す）
        config.userContentController.add(self, name: "native")
        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.isHidden = true // ページを開くまでは最初の画面を見せる
        view.addSubview(webView)

        buildStartPanel()
        buildPreview()
        session.delegate = self
    }

    private func buildPreview() {
        let blue = UIColor(red: 0.11, green: 0.31, blue: 0.85, alpha: 1)
        preview.frame = previewFrame(large: false)
        preview.layer.cornerRadius = 12
        preview.layer.borderWidth = 2
        preview.layer.borderColor = blue.cgColor
        preview.clipsToBounds = true
        sceneView.frame = preview.bounds
        sceneView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        sceneView.session = session // 計測と同じ ARKit のセッションを映す
        sceneView.delegate = self
        sceneView.automaticallyUpdatesLighting = true
        preview.addSubview(sceneView)
        view.addSubview(preview)
        // ドラッグで移動、ダブルタップで大きさを切り替え
        preview.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(dragPreview(_:))))
        let dbl = UITapGestureRecognizer(target: self, action: #selector(togglePreviewSize))
        dbl.numberOfTapsRequired = 2
        preview.addGestureRecognizer(dbl)
    }

    private func previewFrame(large: Bool) -> CGRect {
        let w: CGFloat = large ? 210 : 120
        let h = w * 4 / 3
        let b = view.bounds
        return CGRect(x: 12, y: b.height - h - 24, width: w, height: h)
    }

    // 画面が回転したら、カメラの小窓を新しい画面の左下に置き直す
    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: { _ in
            self.preview.frame = self.previewFrame(large: self.previewLarge)
        })
    }

    @objc private func dragPreview(_ g: UIPanGestureRecognizer) {
        let t = g.translation(in: view)
        var c = preview.center
        c.x = min(max(c.x + t.x, preview.bounds.width / 2), view.bounds.width - preview.bounds.width / 2)
        c.y = min(max(c.y + t.y, preview.bounds.height / 2), view.bounds.height - preview.bounds.height / 2)
        preview.center = c
        g.setTranslation(.zero, in: view)
    }

    @objc private func togglePreviewSize() {
        previewLarge.toggle()
        let origin = preview.frame.origin
        var f = previewFrame(large: previewLarge)
        f.origin = CGPoint(x: min(origin.x, view.bounds.width - f.width), y: min(origin.y, view.bounds.height - f.height))
        UIView.animate(withDuration: 0.2) { self.preview.frame = f }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let p = body["preview"] as? String else { return }
        previewWanted = p == "show"
        preview.isHidden = !previewWanted
    }

    // MARK: - Mac のモニターへワイプを送る

    private func startMirror() {
        mirrorTimer?.invalidate()
        mirrorTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 15, repeats: true) { [weak self] _ in self?.sendMirrorFrame() }
    }

    private func sendMirrorFrame() {
        guard mirrorInFlight < 2, let page = webView.url, let host = page.host else { return }
        if !mirrorWatching && Date().timeIntervalSince(mirrorLastSent) < 2 { return }
        var comps = URLComponents()
        comps.scheme = page.scheme
        comps.host = host
        comps.port = page.port
        comps.path = "/api/frame"
        guard let url = comps.url else { return }
        // 小窓の映像（顔のメッシュ・目・視線の線入り）を横 240px の JPEG に
        let shot = sceneView.snapshot()
        let w: CGFloat = 240
        let size = CGSize(width: w, height: w * shot.size.height / max(shot.size.width, 1))
        // 画面の細かさ（3倍）で描くと 1 枚 100KB 近くになり遅れるので、本当に 240px で描く
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let small = UIGraphicsImageRenderer(size: size, format: format).image { _ in shot.draw(in: CGRect(origin: .zero, size: size)) }
        guard let jpeg = small.jpegData(compressionQuality: 0.45) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
        req.httpBody = jpeg
        req.timeoutInterval = 3
        mirrorInFlight += 1
        mirrorLastSent = Date()
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            let watching = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })?["watching"] as? Bool ?? false
            DispatchQueue.main.async {
                self?.mirrorWatching = watching
                self?.mirrorInFlight -= 1
            }
        }.resume()
    }

    // MARK: - 小窓に重ねる顔のメッシュと目

    func renderer(_ renderer: SCNSceneRenderer, nodeFor anchor: ARAnchor) -> SCNNode? {
        guard anchor is ARFaceAnchor, let device = sceneView.device, let geo = ARSCNFaceGeometry(device: device) else { return nil }
        geo.firstMaterial?.fillMode = .lines
        geo.firstMaterial?.diffuse.contents = UIColor(red: 0.23, green: 0.51, blue: 0.96, alpha: 0.8)
        let node = SCNNode(geometry: geo)
        node.addChildNode(eyeNode(name: "eyeR"))
        node.addChildNode(eyeNode(name: "eyeL"))
        return node
    }

    /// 目の位置の赤い点と、視線の向き（目の z 軸方向）の線
    private func eyeNode(name: String) -> SCNNode {
        let eye = SCNNode()
        eye.name = name
        let dot = SCNNode(geometry: SCNSphere(radius: 0.004))
        dot.geometry?.firstMaterial?.diffuse.contents = UIColor.red
        eye.addChildNode(dot)
        let ray = SCNNode(geometry: SCNCylinder(radius: 0.0008, height: 0.12))
        ray.geometry?.firstMaterial?.diffuse.contents = UIColor.red
        ray.eulerAngles.x = .pi / 2 // 円柱は y 軸向きなので、z 軸（視線）向きに倒す
        ray.position = SCNVector3(0, 0, 0.06)
        eye.addChildNode(ray)
        return eye
    }

    func renderer(_ renderer: SCNSceneRenderer, didUpdate node: SCNNode, for anchor: ARAnchor) {
        guard let face = anchor as? ARFaceAnchor else { return }
        (node.geometry as? ARSCNFaceGeometry)?.update(from: face.geometry)
        node.childNode(withName: "eyeR", recursively: false)?.simdTransform = face.rightEyeTransform
        node.childNode(withName: "eyeL", recursively: false)?.simdTransform = face.leftEyeTransform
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
        session.delegate = self // 小窓（ARSCNView）とセッションを共有しても、計測の受け取りはこちらで続ける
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
        view.bringSubviewToFront(preview)
        startMirror()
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
                // 物理モデル用の生の値：目の位置（m、カメラ座標）と、顔の座標での目の向き
                "pos": [Double(p.x), Double(p.y), Double(p.z)],
                "dir": [Double(dz.x), Double(dz.y), Double(dz.z)],
            ]
        }

        let message: [String: Any] = [
            "t": frame.timestamp * 1000,
            "head": [
                "yaw": head.yaw, "pitch": head.pitch, "roll": head.roll,
                "pos": [Double(pos.x), Double(pos.y), Double(pos.z)],
                // 顔の回転（カメラ座標、列優先 3x3）。持つ角度を物理モデルで計算するのに使う
                "R": [0, 1, 2].flatMap { c in [0, 1, 2].map { r in Double(faceInCam[c][r]) } },
            ],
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

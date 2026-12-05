// WKWebView test harness — the same engine Plash uses.
// Build: swiftc -O test/harness.swift -o test/.harness
// Usage: test/.harness <url> <script.json>
//   script.json: [{"wait": 3}, {"js": "..."}, {"capture": "out.png"}, {"print": "expr"}]
// Opens a window at the main screen's size, runs the steps, exits.
import Cocoa
import WebKit

struct Step: Decodable { var wait: Double?; var js: String?; var capture: String?; var print: String?; var snapshot: String? }

class H: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  var w: NSWindow!
  var wv: WKWebView!
  var steps: [Step] = []

  func applicationDidFinishLaunching(_ n: Notification) {
    let args = CommandLine.arguments
    steps = try! JSONDecoder().decode([Step].self, from: Data(contentsOf: URL(fileURLWithPath: args[2])))
    let frame = NSScreen.main!.frame
    let c = WKWebViewConfiguration()
    wv = WKWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: c)
    wv.navigationDelegate = self
    w = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    w.contentView = wv
    w.level = .floating  // stay visible: WebKit hides (and we pause) occluded pages
    w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    w.makeKeyAndOrderFront(nil); w.orderFrontRegardless()
    NSApp.activate(ignoringOtherApps: true)
    wv.load(URLRequest(url: URL(string: args[1])!))
    DispatchQueue.main.asyncAfter(deadline: .now() + 300) { print("TIMEOUT"); exit(2) }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { run(0) }

  func run(_ i: Int) {
    if i >= steps.count { exit(0) }
    let s = steps[i]
    if let t = s.wait { DispatchQueue.main.asyncAfter(deadline: .now() + t) { self.run(i + 1) }; return }
    if let js = s.js { wv.evaluateJavaScript(js) { _, e in if let e = e { print("JS error:", e) }; self.run(i + 1) }; return }
    if let expr = s.print {
      wv.evaluateJavaScript("JSON.stringify(\(expr))") { r, e in print(r ?? "nil", e.map { "\($0)" } ?? ""); self.run(i + 1) }
      return
    }
    if let out = s.snapshot {  // whole page incl. HTML label/tooltip
      wv.takeSnapshot(with: nil) { img, e in
        if let img = img, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
           let png = rep.representation(using: .png, properties: [:]) {
          try! png.write(to: URL(fileURLWithPath: out)); print("snapshot", out)
        } else { print("snapshot failed", e.map { "\($0)" } ?? "") }
        self.run(i + 1)
      }
      return
    }
    if let out = s.capture {
      wv.evaluateJavaScript("window.__livingEarth && window.__livingEarth.capture()") { r, e in
        if let str = r as? String, let comma = str.firstIndex(of: ","),
           let data = Data(base64Encoded: String(str[str.index(after: comma)...])) {
          try! data.write(to: URL(fileURLWithPath: out)); print("captured", out)
        } else { print("capture failed", e.map { "\($0)" } ?? "") }
        self.run(i + 1)
      }
      return
    }
    run(i + 1)
  }
}

let app = NSApplication.shared
let h = H()
app.delegate = h
app.setActivationPolicy(.regular)
app.run()

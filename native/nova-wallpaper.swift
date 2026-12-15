import AppKit
import AVFoundation
import CoreGraphics
import Foundation
import IOKit.ps

final class WallpaperWindowEntry {
    let screen: NSScreen
    let window: NSWindow
    let playerLayer: AVPlayerLayer
    var player: AVQueuePlayer?
    var looper: AVPlayerLooper?
    var statusObservation: NSKeyValueObservation?

    init(screen: NSScreen, gravity: AVLayerVideoGravity) {
        self.screen = screen
        let frame = screen.frame
        let win = NSWindow(
            contentRect: frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        win.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)))
        win.ignoresMouseEvents = true
        win.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        win.isReleasedWhenClosed = false
        win.backgroundColor = .black
        win.isOpaque = true
        win.hasShadow = false

        let contentView = NSView(frame: NSRect(origin: .zero, size: frame.size))
        contentView.wantsLayer = true
        contentView.layer?.backgroundColor = NSColor.black.cgColor
        win.contentView = contentView

        let layer = AVPlayerLayer()
        layer.frame = contentView.bounds
        layer.autoresizingMask = [.layerWidthSizable, .layerHeightSizable]
        layer.videoGravity = gravity
        contentView.layer?.addSublayer(layer)

        self.window = win
        self.playerLayer = layer
    }

    func load(asset: AVURLAsset, gravity: AVLayerVideoGravity, onError: @escaping (String) -> Void) {
        clearPlayer()
        playerLayer.videoGravity = gravity

        let item = AVPlayerItem(asset: asset)
        let queuePlayer = AVQueuePlayer()
        queuePlayer.isMuted = true
        queuePlayer.preventsDisplaySleepDuringVideoPlayback = false

        statusObservation = item.observe(\.status, options: [.new]) { observedItem, _ in
            if observedItem.status == .failed {
                let message = observedItem.error?.localizedDescription ?? "Error al cargar el video"
                DispatchQueue.main.async {
                    onError(message)
                }
            }
        }

        let playerLooper = AVPlayerLooper(player: queuePlayer, templateItem: item)
        self.player = queuePlayer
        self.looper = playerLooper
        self.playerLayer.player = queuePlayer
        window.orderFrontRegardless()
    }

    func setGravity(_ gravity: AVLayerVideoGravity) {
        playerLayer.videoGravity = gravity
    }

    func play() {
        player?.play()
    }

    func pause() {
        player?.pause()
    }

    func clearPlayer() {
        statusObservation?.invalidate()
        statusObservation = nil
        player?.pause()
        looper?.disableLooping()
        looper = nil
        player = nil
        playerLayer.player = nil
    }

    func close() {
        clearPlayer()
        window.orderOut(nil)
        window.close()
    }
}

final class WallpaperController: NSObject {
    private var entries: [WallpaperWindowEntry] = []
    private var currentPath: String?
    private var currentGravity: AVLayerVideoGravity = .resizeAspectFill
    private var smartPauseEnabled: Bool = true
    private var manualPaused: Bool = false
    private var autoPauseReason: String? = nil
    private var lastEmittedStatus: String = ""
    private var lastEmittedReason: String = ""
    private var monitorTimer: Timer?

    override init() {
        super.init()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(screensDidChange),
            name: NSApplication.didChangeScreenParametersNotification,
            object: nil
        )
        startSmartPauseTimer()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        monitorTimer?.invalidate()
    }

    @objc private func screensDidChange() {
        guard let path = currentPath else { return }
        applyVideo(path: path, gravity: currentGravity, smartPause: smartPauseEnabled)
    }

    func handleCommand(_ json: [String: Any]) {
        guard let cmd = json["cmd"] as? String else { return }

        switch cmd {
        case "set_video":
            guard let path = json["path"] as? String, !path.isEmpty else {
                emitStatus("error", reason: "file_error", message: "Ruta de video vacía")
                return
            }
            let gravityStr = (json["gravity"] as? String) ?? "fill"
            let gravity = mapGravity(gravityStr)
            let smartPause = (json["smartPause"] as? Bool) ?? true
            manualPaused = false
            applyVideo(path: path, gravity: gravity, smartPause: smartPause)

        case "set_options":
            if let gravityStr = json["gravity"] as? String {
                currentGravity = mapGravity(gravityStr)
                entries.forEach { $0.setGravity(currentGravity) }
            }
            if let smartPause = json["smartPause"] as? Bool {
                smartPauseEnabled = smartPause
                evaluateSmartPause()
            }

        case "pause":
            manualPaused = true
            entries.forEach { $0.pause() }
            emitStatus("paused", reason: "manual")

        case "resume":
            manualPaused = false
            evaluateSmartPause(forceUpdate: true)

        case "stop":
            stopPlayback()

        case "quit":
            stopPlayback()
            NSApplication.shared.terminate(nil)

        default:
            break
        }
    }

    private func mapGravity(_ value: String) -> AVLayerVideoGravity {
        switch value {
        case "fit":
            return .resizeAspect
        case "stretch":
            return .resize
        default:
            return .resizeAspectFill
        }
    }

    private func applyVideo(path: String, gravity: AVLayerVideoGravity, smartPause: Bool) {
        guard FileManager.default.fileExists(atPath: path) else {
            stopPlayback(emit: false)
            emitStatus("error", reason: "file_error", message: "El archivo no existe: \(path)")
            return
        }

        currentPath = path
        currentGravity = gravity
        smartPauseEnabled = smartPause

        rebuildWindows(gravity: gravity)

        let url = URL(fileURLWithPath: path)
        let asset = AVURLAsset(url: url)

        for entry in entries {
            entry.load(asset: asset, gravity: gravity) { [weak self] errorMessage in
                self?.emitStatus("error", reason: "file_error", message: errorMessage)
            }
        }

        evaluateSmartPause(forceUpdate: true)
    }

    private func rebuildWindows(gravity: AVLayerVideoGravity) {
        entries.forEach { $0.close() }
        entries.removeAll()

        for screen in NSScreen.screens {
            let entry = WallpaperWindowEntry(screen: screen, gravity: gravity)
            entries.append(entry)
        }
    }

    private func stopPlayback(emit: Bool = true) {
        currentPath = nil
        manualPaused = false
        autoPauseReason = nil
        entries.forEach { $0.close() }
        entries.removeAll()
        if emit {
            emitStatus("stopped", reason: "manual")
        }
    }

    private func startSmartPauseTimer() {
        monitorTimer = Timer.scheduledTimer(withTimeInterval: 2.5, repeats: true) { [weak self] _ in
            self?.evaluateSmartPause()
        }
    }

    private func evaluateSmartPause(forceUpdate: Bool = false) {
        guard currentPath != nil, !entries.isEmpty else { return }

        if manualPaused {
            entries.forEach { $0.pause() }
            if forceUpdate || lastEmittedStatus != "paused" || lastEmittedReason != "manual" {
                emitStatus("paused", reason: "manual")
            }
            return
        }

        var nextReason: String? = nil
        if smartPauseEnabled {
            if isLowBatteryOrLowPower() {
                nextReason = "low_battery"
            } else if hasFullscreenApp() {
                nextReason = "fullscreen_app"
            }
        }

        autoPauseReason = nextReason
        if let reason = nextReason {
            entries.forEach { $0.pause() }
            if forceUpdate || lastEmittedStatus != "paused" || lastEmittedReason != reason {
                emitStatus("paused", reason: reason)
            }
        } else {
            entries.forEach { $0.play() }
            if forceUpdate || lastEmittedStatus != "playing" {
                emitStatus("playing", reason: "ok")
            }
        }
    }

    private func isLowBatteryOrLowPower() -> Bool {
        if ProcessInfo.processInfo.isLowPowerModeEnabled {
            return true
        }
        guard let snapshot = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
              let list = IOPSCopyPowerSourcesList(snapshot)?.takeRetainedValue() as? [CFTypeRef] else {
            return false
        }
        for ps in list {
            guard let desc = IOPSGetPowerSourceDescription(snapshot, ps)?.takeUnretainedValue() as? [String: Any] else {
                continue
            }
            if let state = desc[kIOPSPowerSourceStateKey] as? String,
               state == kIOPSBatteryPowerValue,
               let capacity = desc[kIOPSCurrentCapacityKey] as? Int,
               capacity <= 20 {
                return true
            }
        }
        return false
    }

    private func hasFullscreenApp() -> Bool {
        let myPid = ProcessInfo.processInfo.processIdentifier
        let ignoredOwners: Set<String> = [
            "Dock", "Window Server", "WindowServer", "SystemUIServer",
            "Control Center", "Notification Center", "Finder"
        ]
        guard let windowList = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) as? [[String: Any]] else {
            return false
        }

        let screenSizes = NSScreen.screens.map { $0.frame.size }
        for info in windowList {
            guard let layer = info[kCGWindowLayer as String] as? Int, layer == 0,
                  let pid = info[kCGWindowOwnerPID as String] as? Int32, pid != myPid,
                  let boundsDict = info[kCGWindowBounds as String] as? [String: Any],
                  let width = boundsDict["Width"] as? CGFloat,
                  let height = boundsDict["Height"] as? CGFloat else {
                continue
            }
            if let owner = info[kCGWindowOwnerName as String] as? String, ignoredOwners.contains(owner) {
                continue
            }
            for size in screenSizes {
                if width >= size.width - 2 && height >= size.height - 2 {
                    return true
                }
            }
        }
        return false
    }

    private func emitStatus(_ status: String, reason: String, message: String? = nil) {
        lastEmittedStatus = status
        lastEmittedReason = reason
        var payload: [String: Any] = [
            "type": "status",
            "status": status,
            "reason": reason
        ]
        if let message = message {
            payload["message"] = message
        }
        if let data = try? JSONSerialization.data(withJSONObject: payload),
           let line = String(data: data, encoding: .utf8) {
            print(line)
            fflush(stdout)
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

let controller = WallpaperController()

DispatchQueue.global(qos: .userInitiated).async {
    while let line = readLine(strippingNewline: true) {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let data = trimmed.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            continue
        }
        DispatchQueue.main.async {
            controller.handleCommand(json)
        }
    }
    DispatchQueue.main.async {
        NSApplication.shared.terminate(nil)
    }
}

app.run()

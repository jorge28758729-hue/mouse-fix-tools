import AppKit
import CoreGraphics
import Foundation
import ScreenCaptureKit

func parseArg(_ flag: String, defaultVal: String) -> String {
    let args = CommandLine.arguments
    if let idx = args.firstIndex(of: flag), idx + 1 < args.count {
        return args[idx + 1]
    }
    return defaultVal
}

let width = UInt32(parseArg("--width", defaultVal: "1024")) ?? 1024
let height = UInt32(parseArg("--height", defaultVal: "600")) ?? 600
let fps = max(1.0, min(20.0, Double(parseArg("--fps", defaultVal: "10")) ?? 10.0))
let quality = max(0.2, min(0.95, Double(parseArg("--quality", defaultVal: "0.60")) ?? 0.60))
let mirrorMain = CommandLine.arguments.contains("--mirror-main")

// Keep RunLoop.main running for CoreGraphics callbacks

func logStderr(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let str = String(data: data, encoding: .utf8) {
        FileHandle.standardError.write((str + "\n").data(using: .utf8)!)
    }
}

var displayID: CGDirectDisplayID = CGMainDisplayID()
var virtualDisplay: CGVirtualDisplay? = nil

if !mirrorMain {
    let descriptor = CGVirtualDisplayDescriptor()
    descriptor.name = "MOUSE FIX Virtual Display"
    descriptor.maxPixelsWide = width
    descriptor.maxPixelsHigh = height
    descriptor.sizeInMillimeters = CGSize(width: Double(width) * 0.26, height: Double(height) * 0.26)
    descriptor.productID = 0x1337
    descriptor.vendorID = 0x1337
    descriptor.serialNum = 0x0001
    descriptor.redPrimary = CGPoint(x: 0.680, y: 0.320)
    descriptor.greenPrimary = CGPoint(x: 0.265, y: 0.690)
    descriptor.bluePrimary = CGPoint(x: 0.150, y: 0.060)
    descriptor.whitePoint = CGPoint(x: 0.3125, y: 0.3291)
    descriptor.queue = DispatchQueue.global(qos: .userInteractive)
    descriptor.terminationHandler = { _, _ in
        logStderr(["status": "terminated"])
        exit(0)
    }

    guard let vd = CGVirtualDisplay(descriptor: descriptor) else {
        logStderr(["status": "error", "message": "Failed to create CGVirtualDisplay"])
        exit(1)
    }
    guard let mode = CGVirtualDisplayMode(width: width, height: height, refreshRate: 60.0) else {
        logStderr(["status": "error", "message": "Failed to create CGVirtualDisplayMode"])
        exit(1)
    }
    let settings = CGVirtualDisplaySettings()
    settings.hiDPI = 0
    settings.modes = [mode]
    if !vd.apply(settings) {
        logStderr(["status": "error", "message": "Failed to apply display settings"])
        exit(1)
    }
    virtualDisplay = vd
    displayID = vd.displayID
}
logStderr(["status": "ready", "displayId": displayID, "width": width, "height": height, "mirrorMain": mirrorMain])

// Input listener on background thread
DispatchQueue.global(qos: .userInteractive).async {
    while let line = readLine(strippingNewline: true) {
        guard let data = line.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = json["type"] as? String else {
            continue
        }
        if type == "stop" {
            exit(0)
        }
        guard let nx = json["x"] as? Double, let ny = json["y"] as? Double else { continue }
        let clampedX = max(0.0, min(1.0, nx))
        let clampedY = max(0.0, min(1.0, ny))
        let bounds = CGDisplayBounds(displayID)
        let pt = CGPoint(
            x: bounds.origin.x + clampedX * bounds.size.width,
            y: bounds.origin.y + clampedY * bounds.size.height
        )

        DispatchQueue.main.async {
            switch type {
            case "move":
                CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
            case "click":
                CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
                CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
            case "doubleClick":
                if let down1 = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left),
                   let up1 = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left),
                   let down2 = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left),
                   let up2 = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left) {
                    down2.setIntegerValueField(.mouseEventClickState, value: 2)
                    up2.setIntegerValueField(.mouseEventClickState, value: 2)
                    down1.post(tap: .cghidEventTap)
                    up1.post(tap: .cghidEventTap)
                    down2.post(tap: .cghidEventTap)
                    up2.post(tap: .cghidEventTap)
                }
            case "rightClick":
                CGEvent(mouseEventSource: nil, mouseType: .rightMouseDown, mouseCursorPosition: pt, mouseButton: .right)?.post(tap: .cghidEventTap)
                CGEvent(mouseEventSource: nil, mouseType: .rightMouseUp, mouseCursorPosition: pt, mouseButton: .right)?.post(tap: .cghidEventTap)
            default:
                break
            }
        }
    }
}

// ScreenCaptureKit frame capture loop
let stdoutHandle = FileHandle.standardOutput
let intervalNs = UInt64((1.0 / fps) * 1_000_000_000)

Task {
    // Allow WindowServer and ScreenCaptureKit to register the virtual display
    try? await Task.sleep(nanoseconds: 800_000_000)
    var cachedFilter: SCContentFilter?
    let streamCfg = SCStreamConfiguration()
    streamCfg.width = Int(width)
    streamCfg.height = Int(height)
    streamCfg.pixelFormat = kCVPixelFormatType_32BGRA
    streamCfg.colorSpaceName = CGColorSpace.sRGB
    streamCfg.showsCursor = true

    while true {
        let startTs = DispatchTime.now().uptimeNanoseconds
        if cachedFilter == nil {
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
                if let targetDisplay = content.displays.first(where: { $0.displayID == displayID }) {
                    cachedFilter = SCContentFilter(display: targetDisplay, excludingWindows: [])
                    logStderr(["status": "capturing", "displayId": displayID])
                }
            } catch {
                logStderr(["status": "sc_error", "message": error.localizedDescription])
            }
        }
        if let filter = cachedFilter {
            do {
                let cgImage = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: streamCfg)
                let rep = NSBitmapImageRep(cgImage: cgImage)
                if let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: quality]) {
                    var lenBE = UInt32(jpegData.count).bigEndian
                    let header = Data(bytes: &lenBE, count: 4)
                    stdoutHandle.write(header)
                    stdoutHandle.write(jpegData)
                }
            } catch {
                logStderr(["status": "frame_error", "message": error.localizedDescription])
                cachedFilter = nil
            }
        }
        let elapsed = DispatchTime.now().uptimeNanoseconds - startTs
        if elapsed < intervalNs {
            try? await Task.sleep(nanoseconds: intervalNs - elapsed)
        }
    }
}

RunLoop.main.run()

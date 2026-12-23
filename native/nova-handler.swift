import Foundation
import CoreGraphics
import AppKit

// Nova Mouse - Native Event Handler
// Intercepts mouse, keyboard, and trackpad edge gestures system-wide.

struct MouseEvent: Codable {
    let type: String
    let button: Int?
    let keyCode: Int?
    let flags: UInt64?
    let isRepeat: Bool?
    let x: Double?
    let y: Double?
}

struct TrackpadSeekEvent: Codable {
    let type: String
    let direction: String
}

// MARK: - MultitouchSupport Private Framework Bridge

struct MTPoint {
    var x: Float
    var y: Float
}

struct MTVector {
    var position: MTPoint
    var velocity: MTPoint
}

struct MTFinger {
    var frame: Int32
    var timestamp: Double
    var identifier: Int32
    var state: Int32
    var foo3: Int32
    var foo4: Int32
    var normalizedVector: MTVector
    var size: Float
    var zero1: Int32
    var angle: Float
    var majorAxis: Float
    var minorAxis: Float
    var absoluteVector: MTVector
    var zero2: Int32
    var zero3: Int32
    var density: Float
}

typealias MTDeviceRef = UnsafeMutableRawPointer
typealias MTFrameCallback = @convention(c) (
    UnsafeMutableRawPointer?,
    UnsafeMutableRawPointer?,
    Int32,
    Double,
    Int32
) -> Int32

@_silgen_name("MTDeviceCreateList")
func MTDeviceCreateList() -> Unmanaged<CFArray>?

@_silgen_name("MTRegisterContactFrameCallback")
func MTRegisterContactFrameCallback(_ device: MTDeviceRef, _ callback: MTFrameCallback)

@_silgen_name("MTDeviceStart")
func MTDeviceStart(_ device: MTDeviceRef, _ mode: Int32)

// MARK: - CLI Configuration

func argValue(_ name: String) -> String? {
    guard let idx = CommandLine.arguments.firstIndex(of: name),
          idx + 1 < CommandLine.arguments.count else {
        return nil
    }
    return CommandLine.arguments[idx + 1]
}

var invertScroll = CommandLine.arguments.contains("--invert-scroll")
var trackpadGesturesEnabled = CommandLine.arguments.contains("--trackpad-gestures")
var edgeWidth: Float = Float(argValue("--edge-width") ?? "") ?? 0.12
var edgeSensitivity: Float = Float(argValue("--edge-sensitivity") ?? "") ?? 1.0
var edgeRightEnabled = (argValue("--edge-right") ?? "1") == "1"
var edgeLeftEnabled = (argValue("--edge-left") ?? "1") == "1"
var edgeTopEnabled = (argValue("--edge-top") ?? "1") == "1"
var edgeBottomEnabled = (argValue("--edge-bottom") ?? "1") == "1"

edgeWidth = min(0.22, max(0.06, edgeWidth))
edgeSensitivity = min(2.0, max(0.5, edgeSensitivity))

var lastFlags: UInt64 = 0

func sendEvent<T: Encodable>(_ event: T) {
    if let jsonData = try? JSONEncoder().encode(event),
       let jsonString = String(data: jsonData, encoding: .utf8) {
        print(jsonString)
        fflush(stdout)
    }
}

// MARK: - System Media Key Helper (Volume, Brightness, Keyboard Illumination)

// NX_KEYTYPE constants from IOKit/hidsystem/ev_keymap.h
let NX_KEYTYPE_SOUND_UP: UInt32 = 0
let NX_KEYTYPE_SOUND_DOWN: UInt32 = 1
let NX_KEYTYPE_BRIGHTNESS_UP: UInt32 = 2
let NX_KEYTYPE_BRIGHTNESS_DOWN: UInt32 = 3
let NX_KEYTYPE_ILLUMINATION_UP: UInt32 = 21
let NX_KEYTYPE_ILLUMINATION_DOWN: UInt32 = 22

func postSystemMediaKey(_ key: UInt32) {
    func sendKey(down: Bool) {
        let flags = NSEvent.ModifierFlags(rawValue: down ? 0xa00 : 0xb00)
        let data1 = Int((key << 16) | (down ? 0xa00 : 0xb00))
        if let ev = NSEvent.otherEvent(
            with: .systemDefined,
            location: .zero,
            modifierFlags: flags,
            timestamp: 0,
            windowNumber: 0,
            context: nil,
            subtype: 8,
            data1: data1,
            data2: -1
        ) {
            ev.cgEvent?.post(tap: .cghidEventTap)
        }
    }
    sendKey(down: true)
    sendKey(down: false)
}

// MARK: - Trackpad Edge Gesture State

enum TrackpadEdge {
    case none
    case right
    case left
    case top
    case bottom
}

final class TrackpadGestureState {
    private let lock = NSLock()
    private var fnPressed = false
    private var activeEdge: TrackpadEdge = .none
    private var activeFingerId: Int32 = -1
    private var lastX: Float = 0
    private var lastY: Float = 0
    private var accumulator: Float = 0
    private var lastSeekTime: TimeInterval = 0
    private var cursorDisassociated = false
    private var lockedCursorPos: CGPoint? = nil

    private func updateCursorAssociationLocked(shouldFreeze: Bool) {
        if shouldFreeze && !cursorDisassociated {
            cursorDisassociated = true
            let pos = CGEvent(source: nil)?.location
            lockedCursorPos = pos
            CGAssociateMouseAndMouseCursorPosition(0)
            if let pos = pos {
                CGWarpMouseCursorPosition(pos)
            }
            DispatchQueue.main.async {
                CGAssociateMouseAndMouseCursorPosition(0)
                if let pos = pos {
                    CGWarpMouseCursorPosition(pos)
                }
            }
        } else if !shouldFreeze && cursorDisassociated {
            cursorDisassociated = false
            lockedCursorPos = nil
            CGAssociateMouseAndMouseCursorPosition(1)
            DispatchQueue.main.async {
                CGAssociateMouseAndMouseCursorPosition(1)
            }
        }
    }

    func getLockedCursorPos() -> CGPoint? {
        lock.lock()
        let pos = (trackpadGesturesEnabled && fnPressed && activeEdge != .none) ? lockedCursorPos : nil
        lock.unlock()
        return pos
    }

    func restoreCursor() {
        lock.lock()
        activeEdge = .none
        activeFingerId = -1
        accumulator = 0
        updateCursorAssociationLocked(shouldFreeze: false)
        lock.unlock()
    }

    func setFnPressed(_ pressed: Bool) {
        lock.lock()
        fnPressed = pressed
        if !pressed {
            activeEdge = .none
            activeFingerId = -1
            accumulator = 0
            updateCursorAssociationLocked(shouldFreeze: false)
        }
        lock.unlock()
    }

    func shouldBlockCursor() -> Bool {
        lock.lock()
        let block = trackpadGesturesEnabled && fnPressed && activeEdge != .none
        lock.unlock()
        return block
    }

    func processFrame(fingers: UnsafePointer<MTFinger>, count: Int) {
        guard trackpadGesturesEnabled else { return }

        lock.lock()
        let isFn = fnPressed
        lock.unlock()

        if !isFn {
            return
        }

        // Collect active touching fingers (state 3 = make touch, 4 = touching)
        var touchingIndices: [Int] = []
        for i in 0..<count {
            let st = fingers[i].state
            if st == 3 || st == 4 {
                touchingIndices.append(i)
            }
        }

        if touchingIndices.count != 1 {
            lock.lock()
            activeEdge = .none
            activeFingerId = -1
            accumulator = 0
            updateCursorAssociationLocked(shouldFreeze: false)
            lock.unlock()
            return
        }

        let finger = fingers[touchingIndices[0]]
        let x = finger.normalizedVector.position.x
        let y = finger.normalizedVector.position.y

        lock.lock()
        if activeFingerId != finger.identifier || activeEdge == .none {
            let detected = detectEdge(x: x, y: y)
            if detected != .none {
                activeEdge = detected
                activeFingerId = finger.identifier
                lastX = x
                lastY = y
                accumulator = 0
                updateCursorAssociationLocked(shouldFreeze: true)
            } else {
                updateCursorAssociationLocked(shouldFreeze: false)
            }
            lock.unlock()
            return
        }

        let edge = activeEdge
        let dx = x - lastX
        let dy = y - lastY
        lastX = x
        lastY = y

        let delta: Float
        switch edge {
        case .right, .left:
            delta = dy
        case .top, .bottom:
            delta = dx
        case .none:
            delta = 0
        }

        // Ignore unrealistic jumps
        if abs(delta) > 0.25 {
            lock.unlock()
            return
        }

        accumulator += delta
        let stepThreshold: Float = (edge == .bottom ? 0.08 : 0.045) / edgeSensitivity
        var stepsToEmit = 0
        var positive = true

        if accumulator >= stepThreshold {
            stepsToEmit = Int(accumulator / stepThreshold)
            accumulator -= Float(stepsToEmit) * stepThreshold
            positive = true
        } else if accumulator <= -stepThreshold {
            stepsToEmit = Int(-accumulator / stepThreshold)
            accumulator += Float(stepsToEmit) * stepThreshold
            positive = false
        }

        let now = ProcessInfo.processInfo.systemUptime
        let canSeek = (now - lastSeekTime) >= 0.14
        if edge == .bottom && stepsToEmit > 0 && canSeek {
            lastSeekTime = now
        }
        lock.unlock()

        if stepsToEmit <= 0 { return }

        let cappedSteps = min(stepsToEmit, 3)
        switch edge {
        case .right:
            let key = positive ? NX_KEYTYPE_SOUND_UP : NX_KEYTYPE_SOUND_DOWN
            for _ in 0..<cappedSteps { postSystemMediaKey(key) }
        case .left:
            let key = positive ? NX_KEYTYPE_BRIGHTNESS_UP : NX_KEYTYPE_BRIGHTNESS_DOWN
            for _ in 0..<cappedSteps { postSystemMediaKey(key) }
        case .top:
            let key = positive ? NX_KEYTYPE_ILLUMINATION_UP : NX_KEYTYPE_ILLUMINATION_DOWN
            for _ in 0..<cappedSteps { postSystemMediaKey(key) }
        case .bottom:
            if canSeek {
                sendEvent(TrackpadSeekEvent(type: "trackpad-seek", direction: positive ? "forward" : "backward"))
            }
        case .none:
            break
        }
    }

    private func detectEdge(x: Float, y: Float) -> TrackpadEdge {
        if edgeRightEnabled && x >= (1.0 - edgeWidth) { return .right }
        if edgeLeftEnabled && x <= edgeWidth { return .left }
        if edgeTopEnabled && y >= (1.0 - edgeWidth) { return .top }
        if edgeBottomEnabled && y <= edgeWidth { return .bottom }
        return .none
    }
}

let gestureState = TrackpadGestureState()
var activeMTDevices: [MTDeviceRef] = []

let mtCallback: MTFrameCallback = { _, data, numFingers, _, _ in
    guard let data = data, numFingers > 0 else {
        gestureState.processFrame(fingers: UnsafePointer<MTFinger>(bitPattern: 1)!, count: 0)
        return 0
    }
    let ptr = data.assumingMemoryBound(to: MTFinger.self)
    gestureState.processFrame(fingers: ptr, count: Int(numFingers))
    return 0
}

func startMultitouchMonitoring() {
    guard trackpadGesturesEnabled else { return }
    guard let listRef = MTDeviceCreateList()?.takeRetainedValue() else { return }
    let count = CFArrayGetCount(listRef)
    for i in 0..<count {
        if let rawPtr = CFArrayGetValueAtIndex(listRef, i) {
            let dev = UnsafeMutableRawPointer(mutating: rawPtr)
            activeMTDevices.append(dev)
            MTRegisterContactFrameCallback(dev, mtCallback)
            MTDeviceStart(dev, 0)
        }
    }
}

// MARK: - CGEventTap

let eventMask = (1 << CGEventType.otherMouseDown.rawValue) |
                (1 << CGEventType.otherMouseUp.rawValue) |
                (1 << CGEventType.otherMouseDragged.rawValue) |
                (1 << CGEventType.mouseMoved.rawValue) |
                (1 << CGEventType.leftMouseDragged.rawValue) |
                (1 << CGEventType.scrollWheel.rawValue) |
                (1 << CGEventType.keyDown.rawValue) |
                (1 << CGEventType.keyUp.rawValue) |
                (1 << CGEventType.flagsChanged.rawValue) |
                (1 << 14) | // systemDefined
                (1 << CGEventType.tabletPointer.rawValue)

guard let eventTap = CGEvent.tapCreate(
    tap: .cgSessionEventTap,
    place: .headInsertEventTap,
    options: .defaultTap,
    eventsOfInterest: CGEventMask(eventMask),
    callback: { (_, type, event, _) -> Unmanaged<CGEvent>? in
        let flags = event.flags.rawValue

        // Ignore synthetic media key events (systemDefined subtype 8) before updating Fn state
        if Int(type.rawValue) == 14 {
            let subtype = event.getIntegerValueField(.mouseEventSubtype)
            if subtype == 8 {
                return Unmanaged.passRetained(event)
            }
        } else {
            let isFnDown = event.flags.contains(.maskSecondaryFn)
            gestureState.setFnPressed(isFnDown)
        }

        // Block cursor movement and scrolling while Fn + trackpad edge gesture is active
        if (type == .mouseMoved || type == .leftMouseDragged || type == .scrollWheel) && gestureState.shouldBlockCursor() {
            if let pos = gestureState.getLockedCursorPos() {
                CGWarpMouseCursorPosition(pos)
            }
            return nil
        }

        if type == .mouseMoved || type == .leftMouseDragged {
            return Unmanaged.passRetained(event)
        }

        var mouseEvent: MouseEvent? = nil
        let location = event.location
        let isRepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0

        if type == .scrollWheel && invertScroll {
            let isContinuous = event.getIntegerValueField(.scrollWheelEventIsContinuous)
            if isContinuous == 0 {
                let deltaY = event.getIntegerValueField(.scrollWheelEventDeltaAxis1)
                event.setIntegerValueField(.scrollWheelEventDeltaAxis1, value: -deltaY)
                let deltaX = event.getIntegerValueField(.scrollWheelEventDeltaAxis2)
                event.setIntegerValueField(.scrollWheelEventDeltaAxis2, value: -deltaX)
            }
            return Unmanaged.passRetained(event)
        } else if type == .scrollWheel {
            return Unmanaged.passRetained(event)
        }

        if type == .otherMouseDown {
            let buttonNumber = event.getIntegerValueField(.mouseEventButtonNumber)
            mouseEvent = MouseEvent(type: "mouse-down", button: Int(buttonNumber), keyCode: nil, flags: flags, isRepeat: nil, x: Double(location.x), y: Double(location.y))
        } else if type == .otherMouseUp {
            let buttonNumber = event.getIntegerValueField(.mouseEventButtonNumber)
            mouseEvent = MouseEvent(type: "mouse-up", button: Int(buttonNumber), keyCode: nil, flags: flags, isRepeat: nil, x: Double(location.x), y: Double(location.y))
        } else if type == .otherMouseDragged {
            let buttonNumber = event.getIntegerValueField(.mouseEventButtonNumber)
            mouseEvent = MouseEvent(type: "mouse-drag", button: Int(buttonNumber), keyCode: nil, flags: flags, isRepeat: nil, x: Double(location.x), y: Double(location.y))
        } else if type == .keyDown {
            let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
            mouseEvent = MouseEvent(type: "key-down", button: nil, keyCode: Int(keyCode), flags: flags, isRepeat: isRepeat, x: nil, y: nil)
        } else if type == .keyUp {
            let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
            mouseEvent = MouseEvent(type: "key-up", button: nil, keyCode: Int(keyCode), flags: flags, isRepeat: isRepeat, x: nil, y: nil)
        } else if type == .flagsChanged {
            let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
            let isDown = (flags & ~lastFlags) != 0
            let eventType = isDown ? "key-down" : "key-up"
            mouseEvent = MouseEvent(type: eventType, button: nil, keyCode: Int(keyCode), flags: flags, isRepeat: isRepeat, x: nil, y: nil)
            lastFlags = flags
        } else if Int(type.rawValue) == 14 { // systemDefined
            let data1 = event.getIntegerValueField(CGEventField(rawValue: 44)!)
            let data2 = event.getIntegerValueField(CGEventField(rawValue: 45)!)
            let subtype = event.getIntegerValueField(.mouseEventSubtype)
            // Ignore synthetic media key events (subtype 8) so our own volume/brightness steps don't loop back
            if subtype != 8 {
                print("{\"type\":\"system-event\",\"subtype\":\(subtype),\"data1\":\(data1),\"data2\":\(data2),\"flags\":\(flags)}")
                fflush(stdout)
            }
        }

        if let ev = mouseEvent {
            sendEvent(ev)
            if ev.keyCode == 114 {
                return nil
            }
        }

        return Unmanaged.passRetained(event)
    },
    userInfo: nil
) else {
    print("Error: Could not create event tap. Make sure Accessibility permissions are granted.")
    exit(1)
}

startMultitouchMonitoring()

signal(SIGTERM) { _ in
    gestureState.restoreCursor()
    exit(0)
}
signal(SIGINT) { _ in
    gestureState.restoreCursor()
    exit(0)
}

let runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, eventTap, 0)
CFRunLoopAddSource(CFRunLoopGetCurrent(), runLoopSource, .commonModes)
CGEvent.tapEnable(tap: eventTap, enable: true)

print("Nova native handler started (Scroll Inversion: \(invertScroll ? "ON" : "OFF"), Trackpad Gestures: \(trackpadGesturesEnabled ? "ON" : "OFF"))")
fflush(stdout)
CFRunLoopRun()

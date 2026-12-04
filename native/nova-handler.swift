import Foundation
import CoreGraphics

// Nova Mouse - Native Event Handler
// This script intercepts mouse and keyboard events system-wide.

struct MouseEvent: Codable {
    let type: String
    let button: Int?
    let keyCode: Int?
    let flags: UInt64?
    let isRepeat: Bool?
    let x: Double?
    let y: Double?
}

var invertScroll = CommandLine.arguments.contains("--invert-scroll")
var lastFlags: UInt64 = 0

func sendEvent(_ event: MouseEvent) {
    if let jsonData = try? JSONEncoder().encode(event),
       let jsonString = String(data: jsonData, encoding: .utf8) {
        print(jsonString)
        fflush(stdout)
    }
}

let eventMask = (1 << CGEventType.otherMouseDown.rawValue) | 
                (1 << CGEventType.otherMouseUp.rawValue) |
                (1 << CGEventType.otherMouseDragged.rawValue) |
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
    callback: { (proxy, type, event, refcon) -> Unmanaged<CGEvent>? in
        
        var mouseEvent: MouseEvent? = nil
        let flags = event.flags.rawValue
        let location = event.location
        let isRepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
        
        if type == .scrollWheel && invertScroll {
            // Check if it's a continuous scroll event (trackpad, magic mouse)
            // kCGScrollWheelEventIsContinuous is 0 for discrete wheel events
            let isContinuous = event.getIntegerValueField(.scrollWheelEventIsContinuous)
            
            if isContinuous == 0 {
                // Invert Vertical Scroll
                let deltaY = event.getIntegerValueField(.scrollWheelEventDeltaAxis1)
                event.setIntegerValueField(.scrollWheelEventDeltaAxis1, value: -deltaY)
                
                // Invert Horizontal Scroll
                let deltaX = event.getIntegerValueField(.scrollWheelEventDeltaAxis2)
                event.setIntegerValueField(.scrollWheelEventDeltaAxis2, value: -deltaX)
            }
            
            // Note: We don't report scroll events to the UI typically to avoid noise,
            // but we allow them to pass through (modified if discrete).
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
            let data1 = event.getIntegerValueField(CGEventField(rawValue: 44)!) // NX_SYSDEFINED_DATA1
            let data2 = event.getIntegerValueField(CGEventField(rawValue: 45)!) // NX_SYSDEFINED_DATA2
            let subtype = event.getIntegerValueField(.mouseEventSubtype)
            
            print("{\"type\":\"system-event\",\"subtype\":\(subtype),\"data1\":\(data1),\"data2\":\(data2),\"flags\":\(flags)}")
            fflush(stdout)
        }
        
        if let ev = mouseEvent {
            sendEvent(ev)
            
            // Si es la tecla F23 (Botón Copilot), consumimos el evento para que macOS no interfiera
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

let runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, eventTap, 0)
CFRunLoopAddSource(CFRunLoopGetCurrent(), runLoopSource, .commonModes)
CGEvent.tapEnable(tap: eventTap, enable: true)

if invertScroll {
    print("Nova native handler started (Scroll Inversion: ON)")
} else {
    print("Nova native handler started")
}
fflush(stdout)
CFRunLoopRun()


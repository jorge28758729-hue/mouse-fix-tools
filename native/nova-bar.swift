import AppKit
import CoreGraphics
import Darwin
import Foundation
import IOKit
import IOKit.ps

// MARK: - Telemetry Snapshot

struct SystemMetrics {
    var downBps: Double = 0
    var upBps: Double = 0
    var totalDownBytes: UInt64 = 0
    var totalUpBytes: UInt64 = 0
    var activeIface: String = "en0"
    var cpuPct: Double = 0
    var ramPct: Double = 0
    var ramUsedBytes: UInt64 = 0
    var ramTotalBytes: UInt64 = ProcessInfo.processInfo.physicalMemory

    var batteryPresent: Bool = false
    var batteryPct: Int = 100
    var batteryCharging: Bool = false
    var batteryPluggedIn: Bool = false
    var batteryCharged: Bool = false
    var batteryTimeRemainingMin: Int = -1
    var batteryCycleCount: Int = 0
    var batteryHealthPct: Int = 100
    var batteryAdapterName: String = ""
    var batteryAdapterWatts: Int = 0

    var diskTotalBytes: UInt64 = 0
    var diskUsedBytes: UInt64 = 0
    var diskFreeBytes: UInt64 = 0
    var diskPct: Double = 0

    func toDictionary() -> [String: Any] {
        return [
            "type": "metrics",
            "downBps": downBps,
            "upBps": upBps,
            "totalDownBytes": totalDownBytes,
            "totalUpBytes": totalUpBytes,
            "iface": activeIface,
            "cpuPct": (cpuPct * 10).rounded() / 10,
            "ramPct": (ramPct * 10).rounded() / 10,
            "ramUsedBytes": ramUsedBytes,
            "ramTotalBytes": ramTotalBytes,
            "batteryPresent": batteryPresent,
            "batteryPct": batteryPct,
            "batteryCharging": batteryCharging,
            "batteryPluggedIn": batteryPluggedIn,
            "batteryCharged": batteryCharged,
            "batteryTimeRemainingMin": batteryTimeRemainingMin,
            "batteryCycleCount": batteryCycleCount,
            "batteryHealthPct": batteryHealthPct,
            "batteryAdapterName": batteryAdapterName,
            "batteryAdapterWatts": batteryAdapterWatts,
            "diskTotalBytes": diskTotalBytes,
            "diskUsedBytes": diskUsedBytes,
            "diskFreeBytes": diskFreeBytes,
            "diskPct": (diskPct * 10).rounded() / 10,
        ]
    }
}

// MARK: - Formatting & Colors

func formatCompactSpeed(_ bps: Double) -> String {
    let safe = max(0, bps)
    if safe < 1024 {
        return String(format: "%3d B/s", Int(safe.rounded()))
    }
    let kb = safe / 1024.0
    if kb < 1024 {
        if kb >= 100 {
            return String(format: "%3.0f KB/s", kb)
        }
        return String(format: "%.1f KB/s", kb)
    }
    let mb = kb / 1024.0
    if mb < 1024 {
        return String(format: "%.1f MB/s", mb)
    }
    let gb = mb / 1024.0
    return String(format: "%.2f GB/s", gb)
}

func formatMinutesCompact(_ totalMin: Int) -> String {
    let h = totalMin / 60
    let m = totalMin % 60
    if h > 0 {
        return String(format: "%dh %02dm", h, m)
    }
    return "\(m)m"
}

func formatBatteryAutonomy(_ m: SystemMetrics) -> String {
    if !m.batteryPresent { return "AC" }
    if m.batteryPluggedIn && m.batteryCharged { return "Cargada" }
    if m.batteryCharging {
        if m.batteryTimeRemainingMin > 0 {
            return "⚡\(formatMinutesCompact(m.batteryTimeRemainingMin))"
        }
        return "Cargando"
    }
    if m.batteryPluggedIn {
        return "Enchuf."
    }
    if m.batteryTimeRemainingMin > 0 {
        return formatMinutesCompact(m.batteryTimeRemainingMin)
    }
    return "Calc..."
}

func nsColor(hex: UInt32, alpha: CGFloat = 1.0) -> NSColor {
    let r = CGFloat((hex >> 16) & 0xFF) / 255.0
    let g = CGFloat((hex >> 8) & 0xFF) / 255.0
    let b = CGFloat(hex & 0xFF) / 255.0
    return NSColor(srgbRed: r, green: g, blue: b, alpha: alpha)
}

func cpuDynamicColor(_ pct: Double) -> NSColor {
    if pct >= 80 { return nsColor(hex: 0xF43F5E) }
    if pct >= 50 { return nsColor(hex: 0xFBBF24) }
    return nsColor(hex: 0x38BDF8)
}

func ramDynamicColor(_ pct: Double) -> NSColor {
    if pct >= 85 { return nsColor(hex: 0xF43F5E) }
    if pct >= 65 { return nsColor(hex: 0xFBBF24) }
    return nsColor(hex: 0xA78BFA)
}

func batteryDynamicColor(_ m: SystemMetrics) -> NSColor {
    if m.batteryCharging { return nsColor(hex: 0x34D399) }
    if m.batteryPct <= 20 { return nsColor(hex: 0xF43F5E) }
    if m.batteryPct <= 40 { return nsColor(hex: 0xFBBF24) }
    return nsColor(hex: 0x34D399)
}

// MARK: - JSON Stdout IPC

final class IPCEmitter: @unchecked Sendable {
    static let shared = IPCEmitter()
    private let queue = DispatchQueue(label: "com.nova.mousefix.novabar.stdout")

    func send(_ payload: [String: Any]) {
        queue.async {
            guard JSONSerialization.isValidJSONObject(payload),
                  let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
                  let str = String(data: data, encoding: .utf8)
            else { return }
            print(str)
            fflush(stdout)
        }
    }
}

// MARK: - Native C / Mach / IOKit Sampler

final class SystemMetricsSampler {
    private var prevUser: UInt64 = 0
    private var prevSystem: UInt64 = 0
    private var prevIdle: UInt64 = 0
    private var prevNice: UInt64 = 0
    private var hasPrevCpu = false

    private var prevNetByIface: [String: (rx: UInt64, tx: UInt64)] = [:]
    private var hasPrevNet = false
    private var prevNetTime = Date()
    private var totalDown: UInt64 = 0
    private var totalUp: UInt64 = 0

    func sample() -> SystemMetrics {
        var m = SystemMetrics()
        m.cpuPct = sampleCPU()
        let (ramPct, ramUsed, ramTotal) = sampleRAM()
        m.ramPct = ramPct
        m.ramUsedBytes = ramUsed
        m.ramTotalBytes = ramTotal

        let (downBps, upBps, iface) = sampleNetwork()
        m.downBps = downBps
        m.upBps = upBps
        m.totalDownBytes = totalDown
        m.totalUpBytes = totalUp
        m.activeIface = iface

        sampleBattery(into: &m)
        sampleDisk(into: &m)
        return m
    }

    private func sampleCPU() -> Double {
        var size = mach_msg_type_number_t(MemoryLayout<host_cpu_load_info_data_t>.stride / MemoryLayout<integer_t>.stride)
        var cpuInfo = host_cpu_load_info_data_t()
        let result = withUnsafeMutablePointer(to: &cpuInfo) { ptr in
            ptr.withMemoryRebound(to: integer_t.self, capacity: Int(size)) { intPtr in
                host_statistics64(mach_host_self(), HOST_CPU_LOAD_INFO, intPtr, &size)
            }
        }
        guard result == KERN_SUCCESS else { return 0 }

        let user = UInt64(cpuInfo.cpu_ticks.0)
        let system = UInt64(cpuInfo.cpu_ticks.1)
        let idle = UInt64(cpuInfo.cpu_ticks.2)
        let nice = UInt64(cpuInfo.cpu_ticks.3)

        defer {
            prevUser = user
            prevSystem = system
            prevIdle = idle
            prevNice = nice
            hasPrevCpu = true
        }

        guard hasPrevCpu else { return 0 }
        let dUser = user >= prevUser ? user - prevUser : 0
        let dSys = system >= prevSystem ? system - prevSystem : 0
        let dIdle = idle >= prevIdle ? idle - prevIdle : 0
        let dNice = nice >= prevNice ? nice - prevNice : 0

        let used = dUser + dSys + dNice
        let total = used + dIdle
        guard total > 0 else { return 0 }
        return min(100.0, max(0.0, (Double(used) / Double(total)) * 100.0))
    }

    private func sampleRAM() -> (Double, UInt64, UInt64) {
        let totalBytes = ProcessInfo.processInfo.physicalMemory
        var pageSize: vm_size_t = 0
        host_page_size(mach_host_self(), &pageSize)

        var size = mach_msg_type_number_t(MemoryLayout<vm_statistics64_data_t>.stride / MemoryLayout<integer_t>.stride)
        var vmStats = vm_statistics64_data_t()
        let result = withUnsafeMutablePointer(to: &vmStats) { ptr in
            ptr.withMemoryRebound(to: integer_t.self, capacity: Int(size)) { intPtr in
                host_statistics64(mach_host_self(), HOST_VM_INFO64, intPtr, &size)
            }
        }
        guard result == KERN_SUCCESS else { return (0, 0, totalBytes) }

        let internalPages = UInt64(vmStats.internal_page_count)
        let purgeablePages = UInt64(vmStats.purgeable_count)
        let appPages = internalPages >= purgeablePages ? internalPages - purgeablePages : 0
        let wiredPages = UInt64(vmStats.wire_count)
        let compressedPages = UInt64(vmStats.compressor_page_count)

        let usedBytes = min(totalBytes, (appPages + wiredPages + compressedPages) * UInt64(pageSize))
        let pct = totalBytes > 0 ? (Double(usedBytes) / Double(totalBytes)) * 100.0 : 0
        return (min(100.0, max(0.0, pct)), usedBytes, totalBytes)
    }

    private func sampleNetwork() -> (Double, Double, String) {
        var ifaddrPtr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddrPtr) == 0, let firstAddr = ifaddrPtr else {
            return (0, 0, "en0")
        }
        defer { freeifaddrs(ifaddrPtr) }

        var currentCounters: [String: (rx: UInt64, tx: UInt64)] = [:]
        var fallbackCounters: [String: (rx: UInt64, tx: UInt64)] = [:]

        var ptr: UnsafeMutablePointer<ifaddrs>? = firstAddr
        while let current = ptr {
            let flags = Int32(current.pointee.ifa_flags)
            let isUp = (flags & IFF_UP) != 0 && (flags & IFF_RUNNING) != 0
            let isLoopback = (flags & IFF_LOOPBACK) != 0

            if isUp && !isLoopback,
               let addr = current.pointee.ifa_addr,
               addr.pointee.sa_family == UInt8(AF_LINK),
               let dataPtr = current.pointee.ifa_data
            {
                let name = String(cString: current.pointee.ifa_name)
                let ifData = dataPtr.assumingMemoryBound(to: if_data.self).pointee
                let rx = UInt64(ifData.ifi_ibytes)
                let tx = UInt64(ifData.ifi_obytes)

                if name.hasPrefix("en") {
                    currentCounters[name] = (rx, tx)
                } else {
                    fallbackCounters[name] = (rx, tx)
                }
            }
            ptr = current.pointee.ifa_next
        }

        let activeMap = currentCounters.isEmpty ? fallbackCounters : currentCounters
        let now = Date()
        let dt = max(0.2, now.timeIntervalSince(prevNetTime))

        var deltaIn: UInt64 = 0
        var deltaOut: UInt64 = 0
        var topIface = activeMap.keys.sorted().first ?? "en0"
        var topTraffic: UInt64 = 0

        if hasPrevNet {
            for (iface, cur) in activeMap {
                guard let prev = prevNetByIface[iface] else { continue }
                let dIn = cur.rx >= prev.rx ? (cur.rx - prev.rx) : (UInt64(UInt32.max) - prev.rx + cur.rx)
                let dOut = cur.tx >= prev.tx ? (cur.tx - prev.tx) : (UInt64(UInt32.max) - prev.tx + cur.tx)
                deltaIn += dIn
                deltaOut += dOut
                if dIn + dOut > topTraffic {
                    topTraffic = dIn + dOut
                    topIface = iface
                }
            }
            totalDown += deltaIn
            totalUp += deltaOut
        }

        prevNetByIface = activeMap
        prevNetTime = now
        hasPrevNet = true

        return (Double(deltaIn) / dt, Double(deltaOut) / dt, topIface)
    }

    private func sampleBattery(into m: inout SystemMetrics) {
        if let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
           let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef]
        {
            for ps in list {
                guard let desc = IOPSGetPowerSourceDescription(info, ps)?.takeUnretainedValue() as? [String: Any] else {
                    continue
                }
                let type = desc[kIOPSTypeKey as String] as? String
                if type != nil && type != kIOPSInternalBatteryType as String {
                    continue
                }

                m.batteryPresent = true
                let curCap = desc[kIOPSCurrentCapacityKey as String] as? Int ?? 100
                let maxCap = max(1, desc[kIOPSMaxCapacityKey as String] as? Int ?? 100)
                m.batteryPct = min(100, max(0, Int((Double(curCap) / Double(maxCap) * 100.0).rounded())))

                let sourceState = desc[kIOPSPowerSourceStateKey as String] as? String
                m.batteryPluggedIn = (sourceState == kIOPSACPowerValue as String)
                m.batteryCharging = (desc[kIOPSIsChargingKey as String] as? Bool) ?? false
                m.batteryCharged = (desc[kIOPSIsChargedKey as String] as? Bool) ?? false

                if m.batteryCharging {
                    let tFull = desc[kIOPSTimeToFullChargeKey as String] as? Int ?? -1
                    m.batteryTimeRemainingMin = (tFull > 0 && tFull < 65535) ? tFull : -1
                } else if !m.batteryPluggedIn {
                    let tEmpty = desc[kIOPSTimeToEmptyKey as String] as? Int ?? -1
                    m.batteryTimeRemainingMin = (tEmpty > 0 && tEmpty < 65535) ? tEmpty : -1
                } else {
                    m.batteryTimeRemainingMin = -1
                }
                break
            }
        }

        // Read cycle count, battery health, and adapter info from AppleSmartBattery
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSmartBattery"))
        if service != 0 {
            defer { IOObjectRelease(service) }
            var propsRef: Unmanaged<CFMutableDictionary>?
            if IORegistryEntryCreateCFProperties(service, &propsRef, kCFAllocatorDefault, 0) == KERN_SUCCESS,
               let props = propsRef?.takeRetainedValue() as? [String: Any]
            {
                if let cycles = props["CycleCount"] as? Int {
                    m.batteryCycleCount = cycles
                }
                let batteryData = props["BatteryData"] as? [String: Any]
                let designCap = (batteryData?["DesignCapacity"] as? Int) ?? (props["DesignCapacity"] as? Int) ?? 0
                let nominalCap = (batteryData?["NominalChargeCapacity"] as? Int)
                    ?? (props["NominalChargeCapacity"] as? Int)
                    ?? (batteryData?["AppleRawMaxCapacity"] as? Int)
                    ?? 0
                if designCap > 0 && nominalCap > 0 {
                    m.batteryHealthPct = min(100, max(1, Int((Double(nominalCap) / Double(designCap) * 100.0).rounded())))
                }
                if let adapter = props["AdapterDetails"] as? [String: Any] {
                    m.batteryAdapterName = (adapter["Name"] as? String) ?? ""
                    m.batteryAdapterWatts = (adapter["Watts"] as? Int) ?? 0
                }
            }
        }
    }

    private func sampleDisk(into m: inout SystemMetrics) {
        let rootURL = URL(fileURLWithPath: "/")
        let keys: Set<URLResourceKey> = [
            .volumeTotalCapacityKey,
            .volumeAvailableCapacityForImportantUsageKey,
            .volumeAvailableCapacityKey,
        ]
        guard let values = try? rootURL.resourceValues(forKeys: keys),
              let total = values.volumeTotalCapacity, total > 0
        else { return }

        let totalBytes = UInt64(total)
        let freeInt64 = values.volumeAvailableCapacityForImportantUsage
            ?? values.volumeAvailableCapacity.map { Int64($0) }
            ?? 0
        let freeBytes = UInt64(max(0, freeInt64))
        let usedBytes = totalBytes >= freeBytes ? (totalBytes - freeBytes) : 0

        m.diskTotalBytes = totalBytes
        m.diskFreeBytes = freeBytes
        m.diskUsedBytes = usedBytes
        m.diskPct = min(100.0, max(0.0, (Double(usedBytes) / Double(totalBytes)) * 100.0))
    }
}

// MARK: - Menu Bar Custom Views

@MainActor
class MonitorPillView: NSView {
    let tab: String
    var onClick: ((String, NSRect) -> Void)?
    private var isHovered = false
    private var trackingArea: NSTrackingArea?

    init(frame: NSRect, tab: String) {
        self.tab = tab
        super.init(frame: frame)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingArea {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingArea = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        needsDisplay = true
    }

    override func mouseDown(with event: NSEvent) {
        guard let win = window else { return }
        onClick?(tab, win.frame)
    }

    func drawGlassPill(accent: NSColor) {
        let rect = bounds.insetBy(dx: 1, dy: 1.5)
        let path = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        let bg = isHovered ? nsColor(hex: 0x1A2033, alpha: 0.96) : nsColor(hex: 0x0E121E, alpha: 0.88)
        bg.setFill()
        path.fill()

        let strokeColor = isHovered ? accent.withAlphaComponent(0.65) : NSColor.white.withAlphaComponent(0.14)
        strokeColor.setStroke()
        path.lineWidth = 0.85
        path.stroke()
    }
}

@MainActor
final class MenuNetView: MonitorPillView {
    private var downBps: Double = 0
    private var upBps: Double = 0

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 88, height: 22), tab: "net")
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(down: Double, up: Double) {
        downBps = down
        upBps = up
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        drawGlassPill(accent: nsColor(hex: 0x22D3EE))

        let monoFont = NSFont.monospacedDigitSystemFont(ofSize: 9.0, weight: .semibold)
        let downAttrs: [NSAttributedString.Key: Any] = [
            .font: monoFont,
            .foregroundColor: nsColor(hex: 0x22D3EE),
        ]
        let upAttrs: [NSAttributedString.Key: Any] = [
            .font: monoFont,
            .foregroundColor: nsColor(hex: 0x34D399),
        ]

        let downStr = "↓ \(formatCompactSpeed(downBps))" as NSString
        let upStr = "↑ \(formatCompactSpeed(upBps))" as NSString

        downStr.draw(in: NSRect(x: 6, y: 10.2, width: bounds.width - 10, height: 11), withAttributes: downAttrs)
        upStr.draw(in: NSRect(x: 6, y: 1.4, width: bounds.width - 10, height: 11), withAttributes: upAttrs)
    }
}

@MainActor
final class MenuStatView: MonitorPillView {
    private let labelText: String
    private var pct: Double = 0
    private let colorFn: (Double) -> NSColor

    init(tab: String, label: String, colorFn: @escaping (Double) -> NSColor) {
        self.labelText = label
        self.colorFn = colorFn
        super.init(frame: NSRect(x: 0, y: 0, width: 64, height: 22), tab: tab)
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(pct: Double) {
        self.pct = pct
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let accent = colorFn(pct)
        drawGlassPill(accent: accent)

        let labelAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 8.5, weight: .bold),
            .foregroundColor: NSColor.white.withAlphaComponent(0.60),
        ]
        let valAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .bold),
            .foregroundColor: accent,
        ]

        (labelText as NSString).draw(at: NSPoint(x: 6, y: 7), withAttributes: labelAttrs)

        let valText = "\(Int(pct.rounded()))%" as NSString
        let valSize = valText.size(withAttributes: valAttrs)
        valText.draw(at: NSPoint(x: bounds.width - valSize.width - 6, y: 6.2), withAttributes: valAttrs)

        let trackRect = NSRect(x: 6, y: 3.2, width: bounds.width - 12, height: 2.3)
        let trackPath = NSBezierPath(roundedRect: trackRect, xRadius: 1.15, yRadius: 1.15)
        NSColor.white.withAlphaComponent(0.12).setFill()
        trackPath.fill()

        let fillWidth = max(2.3, trackRect.width * CGFloat(min(100, max(0, pct)) / 100.0))
        let fillRect = NSRect(x: trackRect.minX, y: trackRect.minY, width: fillWidth, height: trackRect.height)
        let fillPath = NSBezierPath(roundedRect: fillRect, xRadius: 1.15, yRadius: 1.15)
        accent.setFill()
        fillPath.fill()
    }
}

@MainActor
final class MenuBatteryView: MonitorPillView {
    private var metrics = SystemMetrics()

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 78, height: 22), tab: "battery")
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(metrics: SystemMetrics) {
        self.metrics = metrics
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let accent = batteryDynamicColor(metrics)
        drawGlassPill(accent: accent)

        // Small battery outline on top-left
        let iconRect = NSRect(x: 6, y: 12.2, width: 11, height: 6)
        let iconPath = NSBezierPath(roundedRect: iconRect, xRadius: 1.5, yRadius: 1.5)
        NSColor.white.withAlphaComponent(0.55).setStroke()
        iconPath.lineWidth = 0.9
        iconPath.stroke()

        let nubRect = NSRect(x: iconRect.maxX + 0.5, y: iconRect.minY + 1.8, width: 1.3, height: 2.4)
        NSColor.white.withAlphaComponent(0.55).setFill()
        NSBezierPath(rect: nubRect).fill()

        let fillW = max(1.5, (iconRect.width - 2.4) * CGFloat(metrics.batteryPct) / 100.0)
        let innerRect = NSRect(x: iconRect.minX + 1.2, y: iconRect.minY + 1.2, width: fillW, height: iconRect.height - 2.4)
        accent.setFill()
        NSBezierPath(roundedRect: innerRect, xRadius: 0.7, yRadius: 0.7).fill()

        let pctPrefix = metrics.batteryCharging ? "⚡" : ""
        let pctStr = "\(pctPrefix)\(metrics.batteryPct)%" as NSString
        let pctAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 9.5, weight: .bold),
            .foregroundColor: accent,
        ]
        let pctSize = pctStr.size(withAttributes: pctAttrs)
        pctStr.draw(at: NSPoint(x: bounds.width - pctSize.width - 5.5, y: 10.5), withAttributes: pctAttrs)

        let autoStr = formatBatteryAutonomy(metrics) as NSString
        let autoAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 7.8, weight: .medium),
            .foregroundColor: NSColor.white.withAlphaComponent(0.68),
        ]
        let autoSize = autoStr.size(withAttributes: autoAttrs)
        autoStr.draw(at: NSPoint(x: max(6, (bounds.width - autoSize.width) / 2), y: 2.2), withAttributes: autoAttrs)
    }
}

@MainActor
final class MenuBarController {
    private let batteryItem: NSStatusItem
    private let ramItem: NSStatusItem
    private let cpuItem: NSStatusItem
    private let netItem: NSStatusItem

    private let batteryView = MenuBatteryView()
    private let ramView = MenuStatView(tab: "ram", label: "RAM", colorFn: ramDynamicColor)
    private let cpuView = MenuStatView(tab: "cpu", label: "CPU", colorFn: cpuDynamicColor)
    private let netView = MenuNetView()

    init(onSelect: @escaping (String, NSRect) -> Void) {
        // Created right-to-left so visual order left-to-right is [Net] [CPU] [RAM] [Battery]
        batteryItem = NSStatusBar.system.statusItem(withLength: 78)
        ramItem = NSStatusBar.system.statusItem(withLength: 64)
        cpuItem = NSStatusBar.system.statusItem(withLength: 64)
        netItem = NSStatusBar.system.statusItem(withLength: 88)

        batteryView.onClick = onSelect
        ramView.onClick = onSelect
        cpuView.onClick = onSelect
        netView.onClick = onSelect

        batteryItem.button?.addSubview(batteryView)
        batteryItem.button?.frame = batteryView.bounds
        ramItem.button?.addSubview(ramView)
        ramItem.button?.frame = ramView.bounds
        cpuItem.button?.addSubview(cpuView)
        cpuItem.button?.frame = cpuView.bounds
        netItem.button?.addSubview(netView)
        netItem.button?.frame = netView.bounds
    }

    func update(metrics: SystemMetrics) {
        netView.update(down: metrics.downBps, up: metrics.upBps)
        cpuView.update(pct: metrics.cpuPct)
        ramView.update(pct: metrics.ramPct)
        batteryView.update(metrics: metrics)
    }

    func applyVisibility(showMonitors: Bool, showBattery: Bool) {
        netItem.isVisible = showMonitors
        cpuItem.isVisible = showMonitors
        ramItem.isVisible = showMonitors
        batteryItem.isVisible = showBattery
    }

    func teardown() {
        NSStatusBar.system.removeStatusItem(netItem)
        NSStatusBar.system.removeStatusItem(cpuItem)
        NSStatusBar.system.removeStatusItem(ramItem)
        NSStatusBar.system.removeStatusItem(batteryItem)
    }
}

// MARK: - Touch Bar Interactive Base View

@MainActor
class TouchBarTappableView: NSView, NSGestureRecognizerDelegate {
    static var clickAnim: String = "fireworks"
    static var accentColorHex: String = "#38bdf8"

    private var lastTriggerTime: TimeInterval = 0
    private var lastLongPressTime: TimeInterval = 0
    private var clickRecognizer: NSClickGestureRecognizer?
    private var pressRecognizer: NSPressGestureRecognizer?

    func configureDirectTouch(enableLongPress: Bool = false) {
        allowedTouchTypes = [.direct]
        wantsLayer = true

        let tap = NSClickGestureRecognizer(target: self, action: #selector(handleDirectTap(_:)))
        tap.allowedTouchTypes = [.direct]
        tap.numberOfTouchesRequired = 1
        tap.delaysPrimaryMouseButtonEvents = false
        tap.delegate = self
        addGestureRecognizer(tap)
        clickRecognizer = tap

        if enableLongPress {
            let press = NSPressGestureRecognizer(target: self, action: #selector(handleDirectPress(_:)))
            press.allowedTouchTypes = [.direct]
            press.numberOfTouchesRequired = 1
            press.minimumPressDuration = 0.35
            press.allowableMovement = 16
            press.delaysPrimaryMouseButtonEvents = false
            press.delegate = self
            addGestureRecognizer(press)
            pressRecognizer = press
        }
    }

    func gestureRecognizer(
        _ gestureRecognizer: NSGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: NSGestureRecognizer
    ) -> Bool {
        return true
    }

    @objc private func handleDirectTap(_ sender: NSClickGestureRecognizer) {
        guard sender.state == .ended else { return }
        triggerTapDebounced()
    }

    @objc private func handleDirectPress(_ sender: NSPressGestureRecognizer) {
        guard sender.state == .began else { return }
        lastLongPressTime = Date.timeIntervalSinceReferenceDate
        if let click = clickRecognizer {
            click.isEnabled = false
            click.isEnabled = true
        }
        onDirectLongPress()
    }

    override func mouseDown(with event: NSEvent) {
        triggerTapDebounced()
    }

    private func triggerTapDebounced() {
        let now = Date.timeIntervalSinceReferenceDate
        guard now - lastLongPressTime > 0.7 else { return }
        guard now - lastTriggerTime > 0.22 else { return }
        lastTriggerTime = now
        playClickEffect()
        onDirectTap()
    }

    private func parsedAccentNSColor() -> NSColor {
        let clean = TouchBarTappableView.accentColorHex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        if clean.count == 6, let val = UInt32(clean, radix: 16) {
            return nsColor(hex: val)
        }
        return nsColor(hex: 0x38BDF8)
    }

    private func centeredTransform(_ inner: CATransform3D) -> CATransform3D {
        let cx = bounds.width / 2.0
        let cy = bounds.height / 2.0
        let toCenter = CATransform3DMakeTranslation(cx, cy, 0)
        let fromCenter = CATransform3DMakeTranslation(-cx, -cy, 0)
        return CATransform3DConcat(CATransform3DConcat(fromCenter, inner), toCenter)
    }

    private func playClickEffect() {
        let effect = TouchBarTappableView.clickAnim
        guard effect != "none" else { return }
        wantsLayer = true
        guard let hostLayer = self.layer else { return }
        hostLayer.masksToBounds = false
        let accent = parsedAccentNSColor()

        switch effect {
        case "fireworks":
            let palette: [NSColor] = [
                accent,
                nsColor(hex: 0xF43F5E),
                nsColor(hex: 0xF59E0B),
                nsColor(hex: 0x10B981),
                nsColor(hex: 0xA855F7),
                .white,
            ]
            let cx = bounds.width / 2.0
            let cy = bounds.height / 2.0
            for i in 0..<12 {
                let angle = (Double(i) / 12.0) * (2.0 * Double.pi) + Double.random(in: -0.18...0.18)
                let dist = CGFloat.random(in: 10.0...17.0)
                let dot = CALayer()
                dot.frame = CGRect(x: cx - 1.75, y: cy - 1.75, width: 3.5, height: 3.5)
                dot.cornerRadius = 1.75
                dot.backgroundColor = palette[i % palette.count].cgColor
                hostLayer.addSublayer(dot)

                let dest = CGPoint(x: cx + cos(angle) * dist, y: cy + sin(angle) * dist)
                let posAnim = CABasicAnimation(keyPath: "position")
                posAnim.fromValue = CGPoint(x: cx, y: cy)
                posAnim.toValue = dest

                let opAnim = CABasicAnimation(keyPath: "opacity")
                opAnim.fromValue = 1.0
                opAnim.toValue = 0.0

                let scAnim = CABasicAnimation(keyPath: "transform.scale")
                scAnim.fromValue = 1.2
                scAnim.toValue = 0.25

                let group = CAAnimationGroup()
                group.animations = [posAnim, opAnim, scAnim]
                group.duration = 0.42
                group.timingFunction = CAMediaTimingFunction(name: .easeOut)
                group.isRemovedOnCompletion = false
                group.fillMode = .forwards
                dot.add(group, forKey: "fw")

                DispatchQueue.main.asyncAfter(deadline: .now() + 0.44) {
                    dot.removeFromSuperlayer()
                }
            }

        case "ripple":
            let ring = CAShapeLayer()
            let r: CGFloat = min(bounds.width, bounds.height) * 0.42
            let cx = bounds.width / 2.0
            let cy = bounds.height / 2.0
            ring.frame = CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2)
            ring.path = CGPath(ellipseIn: CGRect(x: 0, y: 0, width: r * 2, height: r * 2), transform: nil)
            ring.fillColor = NSColor.clear.cgColor
            ring.strokeColor = accent.cgColor
            ring.lineWidth = 1.8
            hostLayer.addSublayer(ring)

            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 0.35
            sc.toValue = 2.0
            let op = CABasicAnimation(keyPath: "opacity")
            op.fromValue = 0.9
            op.toValue = 0.0
            let group = CAAnimationGroup()
            group.animations = [sc, op]
            group.duration = 0.38
            group.timingFunction = CAMediaTimingFunction(name: .easeOut)
            group.isRemovedOnCompletion = false
            group.fillMode = .forwards
            ring.add(group, forKey: "ripple")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.40) {
                ring.removeFromSuperlayer()
            }

        case "fast-swirl":
            let anim = CAKeyframeAnimation(keyPath: "transform")
            anim.values = [
                CATransform3DIdentity,
                centeredTransform(CATransform3DMakeRotation(.pi, 0, 0, 1)),
                centeredTransform(CATransform3DMakeRotation(.pi * 2.0, 0, 0, 1)),
            ]
            anim.duration = 0.36
            anim.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            hostLayer.add(anim, forKey: "swirl")

        case "flash-shake":
            let shake = CAKeyframeAnimation(keyPath: "transform.translation.x")
            shake.values = [0, -4, 4, -3, 3, 0]
            shake.duration = 0.30
            hostLayer.add(shake, forKey: "shake")

            let flash = CALayer()
            flash.frame = bounds
            flash.cornerRadius = 6
            flash.backgroundColor = NSColor.white.withAlphaComponent(0.45).cgColor
            hostLayer.addSublayer(flash)
            let op = CABasicAnimation(keyPath: "opacity")
            op.fromValue = 1.0
            op.toValue = 0.0
            op.duration = 0.28
            op.isRemovedOnCompletion = false
            op.fillMode = .forwards
            flash.add(op, forKey: "flash")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.30) {
                flash.removeFromSuperlayer()
            }

        case "bounce":
            let anim = CAKeyframeAnimation(keyPath: "transform")
            anim.values = [
                CATransform3DIdentity,
                centeredTransform(CATransform3DMakeScale(1.22, 1.22, 1)),
                centeredTransform(CATransform3DMakeScale(0.92, 0.92, 1)),
                centeredTransform(CATransform3DMakeScale(1.06, 1.06, 1)),
                CATransform3DIdentity,
            ]
            anim.duration = 0.36
            anim.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            hostLayer.add(anim, forKey: "bounce")

        default:
            break
        }
    }

    func onDirectTap() {}
    func onDirectLongPress() {}
}

// MARK: - Touch Bar Views & Controller (DFRFoundation)

struct DockAppEntry {
    let name: String
    let bundleURL: URL?
    let bundleId: String?
    let icon: NSImage
    let runningApp: NSRunningApplication?
    let isPinned: Bool
    let isActive: Bool
}

@MainActor
final class TouchBarDockItemView: TouchBarTappableView {
    private let entry: DockAppEntry
    private let onTap: (DockAppEntry) -> Void
    private let onLongPress: () -> Void

    init(entry: DockAppEntry, onTap: @escaping (DockAppEntry) -> Void, onLongPress: @escaping () -> Void) {
        self.entry = entry
        self.onTap = onTap
        self.onLongPress = onLongPress
        super.init(frame: NSRect(x: 0, y: 0, width: 34, height: 30))
        configureDirectTouch(enableLongPress: true)
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 34),
            heightAnchor.constraint(equalToConstant: 30),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        if entry.isActive {
            let bgRect = NSRect(x: 2, y: 2, width: 30, height: 26)
            let path = NSBezierPath(roundedRect: bgRect, xRadius: 6, yRadius: 6)
            NSColor.white.withAlphaComponent(0.14).setFill()
            path.fill()
        }

        let iconRect = NSRect(x: 6, y: 6, width: 22, height: 22)
        entry.icon.draw(in: iconRect, from: .zero, operation: .sourceOver, fraction: 1.0)

        if entry.runningApp != nil {
            let dotRect = NSRect(x: 15, y: 1.5, width: 4, height: 4)
            let dotPath = NSBezierPath(ovalIn: dotRect)
            let dotColor = entry.isActive ? nsColor(hex: 0x38BDF8) : NSColor.white.withAlphaComponent(0.75)
            dotColor.setFill()
            dotPath.fill()
        }
    }

    override func onDirectTap() {
        onTap(entry)
    }

    override func onDirectLongPress() {
        onLongPress()
    }
}

@MainActor
final class TouchBarSeparatorView: NSView {
    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 7, height: 30))
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 7),
            heightAnchor.constraint(equalToConstant: 30),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let lineRect = NSRect(x: 3, y: 6, width: 1, height: 18)
        NSColor.white.withAlphaComponent(0.24).setFill()
        NSBezierPath(rect: lineRect).fill()
    }
}

@MainActor
final class TouchBarNetPillView: TouchBarTappableView {
    private var downBps: Double = 0
    private var upBps: Double = 0
    private let onTap: () -> Void
    private let onLongPress: () -> Void

    init(onTap: @escaping () -> Void, onLongPress: @escaping () -> Void) {
        self.onTap = onTap
        self.onLongPress = onLongPress
        super.init(frame: NSRect(x: 0, y: 0, width: 80, height: 28))
        configureDirectTouch(enableLongPress: true)
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 80),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(down: Double, up: Double) {
        downBps = down
        upBps = up
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.14).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let font = NSFont.monospacedDigitSystemFont(ofSize: 8.8, weight: .semibold)
        let dAttrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: nsColor(hex: 0x22D3EE)]
        let uAttrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: nsColor(hex: 0x34D399)]

        ("↓ \(formatCompactSpeed(downBps))" as NSString).draw(in: NSRect(x: 5, y: 13.5, width: 72, height: 12), withAttributes: dAttrs)
        ("↑ \(formatCompactSpeed(upBps))" as NSString).draw(in: NSRect(x: 5, y: 2.5, width: 72, height: 12), withAttributes: uAttrs)
    }

    override func onDirectTap() {
        onTap()
    }

    override func onDirectLongPress() {
        onLongPress()
    }
}

@MainActor
final class TouchBarClockPillView: TouchBarTappableView {
    private let onTap: () -> Void
    private var timer: Timer?
    private var widthConstraint: NSLayoutConstraint!
    private var styleId: String = "modern-digital"
    private var accentHex: String = "#38bdf8"
    private var weatherEmoji: String = ""
    private var weatherTemp: Int? = nil

    private let hmFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        return f
    }()
    private let hFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH"
        return f
    }()
    private let mFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "mm"
        return f
    }()
    private let sFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "ss"
        return f
    }()
    private let dateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_ES")
        f.dateFormat = "EEE d"
        return f
    }()

    init(onTap: @escaping () -> Void) {
        self.onTap = onTap
        super.init(frame: NSRect(x: 0, y: 0, width: 64, height: 28))
        configureDirectTouch(enableLongPress: false)
        translatesAutoresizingMaskIntoConstraints = false
        widthConstraint = widthAnchor.constraint(equalToConstant: 64)
        NSLayoutConstraint.activate([
            widthConstraint,
            heightAnchor.constraint(equalToConstant: 28),
        ])
        timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.needsDisplay = true
            }
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit {
        timer?.invalidate()
    }

    func updateStyle(_ styleId: String, accentHex: String) {
        self.styleId = styleId
        self.accentHex = accentHex
        let w: CGFloat
        switch styleId {
        case "emoji-fun": w = weatherTemp != nil ? 92 : 76
        case "compact-macos": w = 86
        case "binary-geek": w = 78
        case "neon-cyber": w = 74
        case "analog-classic", "analog-minimal": w = 72
        case "flip-retro": w = 64
        default: w = 64
        }
        widthConstraint.constant = w
        needsDisplay = true
    }

    func updateWeather(emoji: String, temp: Int?) {
        self.weatherEmoji = emoji
        self.weatherTemp = temp
        if styleId == "emoji-fun" {
            widthConstraint.constant = temp != nil ? 92 : 76
        }
        needsDisplay = true
    }

    private func accentColor() -> NSColor {
        let clean = accentHex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        if clean.count == 6, let val = UInt32(clean, radix: 16) {
            return nsColor(hex: val)
        }
        return nsColor(hex: 0x38BDF8)
    }

    override func draw(_ dirtyRect: NSRect) {
        let now = Date()
        let hh = hFormatter.string(from: now)
        let mm = mFormatter.string(from: now)
        let ss = sFormatter.string(from: now)
        let hm = hmFormatter.string(from: now)
        let accent = accentColor()
        let rect = bounds.insetBy(dx: 0.5, dy: 1)

        if styleId == "emoji-fun" {
            let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
            nsColor(hex: 0x261B3D).setFill()
            bg.fill()
            nsColor(hex: 0xEC4899).withAlphaComponent(0.45).setStroke()
            bg.lineWidth = 0.9
            bg.stroke()

            let hour = Calendar.current.component(.hour, from: now)
            let fallback = hour >= 6 && hour < 12 ? "☀️" : hour >= 12 && hour < 19 ? "🌤️" : hour >= 19 && hour < 22 ? "🌆" : "🌙"
            let emoji = weatherEmoji.isEmpty ? fallback : weatherEmoji
            let tempSuffix = weatherTemp != nil ? " \(weatherTemp!)°" : ""
            let label = "\(emoji) \(hm)\(tempSuffix)" as NSString
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .bold),
                .foregroundColor: NSColor.white.withAlphaComponent(0.96),
            ]
            let size = label.size(withAttributes: attrs)
            label.draw(at: NSPoint(x: (bounds.width - size.width) / 2.0, y: (bounds.height - size.height) / 2.0), withAttributes: attrs)
            return
        }

        if styleId == "neon-cyber" {
            let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
            nsColor(hex: 0x020617).setFill()
            bg.fill()
            accent.withAlphaComponent(0.75).setStroke()
            bg.lineWidth = 1.0
            bg.stroke()

            let label = "\(hm):\(ss)" as NSString
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedSystemFont(ofSize: 11.5, weight: .black),
                .foregroundColor: accent,
            ]
            let size = label.size(withAttributes: attrs)
            label.draw(at: NSPoint(x: (bounds.width - size.width) / 2.0, y: (bounds.height - size.height) / 2.0), withAttributes: attrs)
            return
        }

        if styleId == "flip-retro" {
            let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
            nsColor(hex: 0x0B0D13).setFill()
            bg.fill()
            NSColor.white.withAlphaComponent(0.18).setStroke()
            bg.lineWidth = 0.8
            bg.stroke()

            let boxW: CGFloat = 24
            let boxH: CGFloat = 20
            let yBox = (bounds.height - boxH) / 2.0
            for (idx, part) in [hh, mm].enumerated() {
                let xBox: CGFloat = idx == 0 ? 5 : bounds.width - boxW - 5
                let box = NSBezierPath(roundedRect: NSRect(x: xBox, y: yBox, width: boxW, height: boxH), xRadius: 4, yRadius: 4)
                nsColor(hex: 0x1E222D).setFill()
                box.fill()
                NSColor.black.withAlphaComponent(0.55).setStroke()
                let midLine = NSBezierPath()
                midLine.move(to: NSPoint(x: xBox, y: bounds.height / 2.0))
                midLine.line(to: NSPoint(x: xBox + boxW, y: bounds.height / 2.0))
                midLine.lineWidth = 0.8
                midLine.stroke()
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .black),
                    .foregroundColor: NSColor.white,
                ]
                let s = part as NSString
                let sz = s.size(withAttributes: attrs)
                s.draw(at: NSPoint(x: xBox + (boxW - sz.width) / 2.0, y: yBox + (boxH - sz.height) / 2.0), withAttributes: attrs)
            }
            let colon = ":" as NSString
            let cAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 11, weight: .bold),
                .foregroundColor: NSColor.white.withAlphaComponent(0.5),
            ]
            let cSz = colon.size(withAttributes: cAttrs)
            colon.draw(at: NSPoint(x: (bounds.width - cSz.width) / 2.0, y: (bounds.height - cSz.height) / 2.0), withAttributes: cAttrs)
            return
        }

        if styleId == "analog-classic" || styleId == "analog-minimal" {
            let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
            nsColor(hex: 0x161B2A).setFill()
            bg.fill()
            NSColor.white.withAlphaComponent(0.16).setStroke()
            bg.lineWidth = 0.8
            bg.stroke()

            let cx: CGFloat = 15
            let cy: CGFloat = bounds.height / 2.0
            let r: CGFloat = 9.5
            let face = NSBezierPath(ovalIn: NSRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
            (styleId == "analog-minimal" ? NSColor.white.withAlphaComponent(0.08) : nsColor(hex: 0x0F172A)).setFill()
            face.fill()
            (styleId == "analog-minimal" ? NSColor.white.withAlphaComponent(0.28) : accent).setStroke()
            face.lineWidth = 1.0
            face.stroke()

            let comps = Calendar.current.dateComponents([.hour, .minute, .second], from: now)
            let sec = Double(comps.second ?? 0)
            let min = Double(comps.minute ?? 0) + sec / 60.0
            let hr = Double((comps.hour ?? 0) % 12) + min / 60.0

            func hand(deg: Double, len: CGFloat, color: NSColor, width: CGFloat) {
                let rad = CGFloat((90.0 - deg) * .pi / 180.0)
                let p = NSBezierPath()
                p.move(to: NSPoint(x: cx, y: cy))
                p.line(to: NSPoint(x: cx + cos(rad) * len, y: cy + sin(rad) * len))
                p.lineWidth = width
                p.lineCapStyle = .round
                color.setStroke()
                p.stroke()
            }
            hand(deg: hr * 30.0, len: 5.0, color: .white, width: 1.5)
            hand(deg: min * 6.0, len: 7.2, color: nsColor(hex: 0xCBD5E1), width: 1.1)
            hand(deg: sec * 6.0, len: 7.8, color: accent, width: 0.7)

            let hmStr = hm as NSString
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedDigitSystemFont(ofSize: 11.0, weight: .bold),
                .foregroundColor: NSColor.white.withAlphaComponent(0.95),
            ]
            let sz = hmStr.size(withAttributes: attrs)
            hmStr.draw(at: NSPoint(x: 29, y: (bounds.height - sz.height) / 2.0), withAttributes: attrs)
            return
        }

        if styleId == "binary-geek" {
            let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
            nsColor(hex: 0x161B2A).setFill()
            bg.fill()
            NSColor.white.withAlphaComponent(0.16).setStroke()
            bg.lineWidth = 0.8
            bg.stroke()

            let comps = Calendar.current.dateComponents([.hour, .minute], from: now)
            let hVal = comps.hour ?? 0
            let mVal = comps.minute ?? 0
            let digits = [hVal / 10, hVal % 10, mVal / 10, mVal % 10]
            for (col, d) in digits.enumerated() {
                for (row, bit) in [8, 4, 2, 1].enumerated() {
                    let dotX = 6.0 + CGFloat(col) * 6.0
                    let dotY = 20.0 - CGFloat(row) * 4.5
                    let dot = NSBezierPath(ovalIn: NSRect(x: dotX, y: dotY, width: 3.2, height: 3.2))
                    ((d & bit) != 0 ? accent : NSColor.white.withAlphaComponent(0.14)).setFill()
                    dot.fill()
                }
            }
            let hmStr = hm as NSString
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedSystemFont(ofSize: 10.5, weight: .bold),
                .foregroundColor: NSColor.white.withAlphaComponent(0.95),
            ]
            let sz = hmStr.size(withAttributes: attrs)
            hmStr.draw(at: NSPoint(x: 34, y: (bounds.height - sz.height) / 2.0), withAttributes: attrs)
            return
        }

        if styleId == "compact-macos" {
            let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
            nsColor(hex: 0x161B2A).setFill()
            bg.fill()
            NSColor.white.withAlphaComponent(0.16).setStroke()
            bg.lineWidth = 0.8
            bg.stroke()

            let dStr = dateFormatter.string(from: now).capitalized
            let label = "\(dStr) \(hm)" as NSString
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedDigitSystemFont(ofSize: 11.0, weight: .semibold),
                .foregroundColor: NSColor.white.withAlphaComponent(0.92),
            ]
            let sz = label.size(withAttributes: attrs)
            label.draw(at: NSPoint(x: (bounds.width - sz.width) / 2.0, y: (bounds.height - sz.height) / 2.0), withAttributes: attrs)
            return
        }

        // modern-digital (default)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.16).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let attrStr = NSMutableAttributedString()
        let mainAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .black),
            .foregroundColor: NSColor.white.withAlphaComponent(0.96),
        ]
        let colonAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .black),
            .foregroundColor: accent,
        ]
        let secAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 8.5, weight: .semibold),
            .foregroundColor: NSColor.white.withAlphaComponent(0.48),
        ]
        attrStr.append(NSAttributedString(string: hh, attributes: mainAttrs))
        attrStr.append(NSAttributedString(string: ":", attributes: colonAttrs))
        attrStr.append(NSAttributedString(string: mm, attributes: mainAttrs))
        attrStr.append(NSAttributedString(string: ":\(ss)", attributes: secAttrs))
        let sz = attrStr.size()
        attrStr.draw(at: NSPoint(x: (bounds.width - sz.width) / 2.0, y: (bounds.height - sz.height) / 2.0))
    }

    override func onDirectTap() {
        onTap()
    }
}

@MainActor
final class TouchBarStatPillView: TouchBarTappableView {
    private let title: String
    private var pct: Double = 0
    private let colorFn: (Double) -> NSColor
    private let onTap: () -> Void
    private let onLongPress: () -> Void

    init(title: String, colorFn: @escaping (Double) -> NSColor, onTap: @escaping () -> Void, onLongPress: @escaping () -> Void) {
        self.title = title
        self.colorFn = colorFn
        self.onTap = onTap
        self.onLongPress = onLongPress
        super.init(frame: NSRect(x: 0, y: 0, width: 60, height: 28))
        configureDirectTouch(enableLongPress: true)
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 60),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(pct: Double) {
        self.pct = pct
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let accent = colorFn(pct)
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.14).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 8.2, weight: .bold),
            .foregroundColor: NSColor.white.withAlphaComponent(0.62),
        ]
        let valAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 10.0, weight: .bold),
            .foregroundColor: accent,
        ]

        (title as NSString).draw(at: NSPoint(x: 5.5, y: 10), withAttributes: titleAttrs)
        let valStr = "\(Int(pct.rounded()))%" as NSString
        let valSize = valStr.size(withAttributes: valAttrs)
        valStr.draw(at: NSPoint(x: bounds.width - valSize.width - 5.5, y: 9), withAttributes: valAttrs)

        let trackRect = NSRect(x: 5.5, y: 4.2, width: bounds.width - 11, height: 2.5)
        NSColor.white.withAlphaComponent(0.12).setFill()
        NSBezierPath(roundedRect: trackRect, xRadius: 1.25, yRadius: 1.25).fill()

        let fillW = max(2.5, trackRect.width * CGFloat(min(100, max(0, pct)) / 100.0))
        let fillRect = NSRect(x: trackRect.minX, y: trackRect.minY, width: fillW, height: trackRect.height)
        accent.setFill()
        NSBezierPath(roundedRect: fillRect, xRadius: 1.25, yRadius: 1.25).fill()
    }

    override func onDirectTap() {
        onTap()
    }

    override func onDirectLongPress() {
        onLongPress()
    }
}

@MainActor
final class TouchBarBatteryPillView: TouchBarTappableView {
    private var metrics = SystemMetrics()
    private let onTap: () -> Void
    private let onLongPress: () -> Void

    init(onTap: @escaping () -> Void, onLongPress: @escaping () -> Void) {
        self.onTap = onTap
        self.onLongPress = onLongPress
        super.init(frame: NSRect(x: 0, y: 0, width: 68, height: 28))
        configureDirectTouch(enableLongPress: true)
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 68),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(metrics: SystemMetrics) {
        self.metrics = metrics
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let accent = batteryDynamicColor(metrics)
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.14).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let pctPrefix = metrics.batteryCharging ? "⚡" : ""
        let pctStr = "\(pctPrefix)\(metrics.batteryPct)%" as NSString
        let pctAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 9.8, weight: .bold),
            .foregroundColor: accent,
        ]
        let pctSize = pctStr.size(withAttributes: pctAttrs)
        pctStr.draw(at: NSPoint(x: (bounds.width - pctSize.width) / 2, y: 12.5), withAttributes: pctAttrs)

        let autoStr = formatBatteryAutonomy(metrics) as NSString
        let autoAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 7.8, weight: .medium),
            .foregroundColor: NSColor.white.withAlphaComponent(0.68),
        ]
        let autoSize = autoStr.size(withAttributes: autoAttrs)
        autoStr.draw(at: NSPoint(x: (bounds.width - autoSize.width) / 2, y: 3.5), withAttributes: autoAttrs)
    }

    override func onDirectTap() {
        onTap()
    }

    override func onDirectLongPress() {
        onLongPress()
    }
}

// MARK: - Spotify Service & Touch Bar Views

struct SpotifyState {
    var isRunning: Bool = false
    var isPlaying: Bool = false
    var trackName: String = "Sin reproducción"
    var artistName: String = "Spotify"
    var artworkURL: String = ""
    var durationSec: Double = 0
    var positionSec: Double = 0
}

func formatTrackTime(_ seconds: Double) -> String {
    let safe = max(0, Int(seconds.rounded()))
    let m = safe / 60
    let s = safe % 60
    return String(format: "%d:%02d", m, s)
}

@MainActor
final class SpotifyService {
    private let scriptQueue = DispatchQueue(label: "com.nova.mousefix.spotify.osascript", qos: .userInitiated)
    private var artworkCache: [String: NSImage] = [:]
    private var inFlightArtworks = Set<String>()
    private var pollTimer: Timer?
    private var playbackObserver: NSObjectProtocol?
    private(set) var state = SpotifyState()

    var onUpdate: ((SpotifyState, NSImage?) -> Void)?

    func startObserving() {
        refresh()
        if pollTimer == nil {
            pollTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    self?.refresh()
                }
            }
        }
        if playbackObserver == nil {
            playbackObserver = DistributedNotificationCenter.default().addObserver(
                forName: NSNotification.Name("com.spotify.client.PlaybackStateChanged"),
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor in
                    self?.refresh()
                }
            }
        }
    }

    func stopObserving() {
        pollTimer?.invalidate()
        pollTimer = nil
        if let obs = playbackObserver {
            DistributedNotificationCenter.default().removeObserver(obs)
            playbackObserver = nil
        }
    }

    private func isSpotifyRunning() -> Bool {
        return !NSRunningApplication.runningApplications(withBundleIdentifier: "com.spotify.client").isEmpty
    }

    func refresh() {
        guard isSpotifyRunning() else {
            state = SpotifyState(isRunning: false)
            onUpdate?(state, nil)
            return
        }

        let script = """
        tell application "Spotify"
          set pState to (player state as string)
          set tName to ""
          set tArtist to ""
          set tArt to ""
          set tDur to 0
          set tPos to 0
          try
            set tName to name of current track
            set tArtist to artist of current track
            set tArt to artwork url of current track
            set tDur to duration of current track
            set tPos to player position
          end try
          return pState & "|||" & tName & "|||" & tArtist & "|||" & tArt & "|||" & (tDur as string) & "|||" & (tPos as string)
        end tell
        """

        scriptQueue.async { [weak self] in
            guard let output = Self.runOsascript(script) else { return }
            let parts = output.components(separatedBy: "|||")
            guard parts.count >= 6 else { return }

            let isPlaying = parts[0].trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "playing"
            let trackName = parts[1].trimmingCharacters(in: .whitespacesAndNewlines)
            let artistName = parts[2].trimmingCharacters(in: .whitespacesAndNewlines)
            let artworkURL = parts[3].trimmingCharacters(in: .whitespacesAndNewlines)
            let rawDur = Double(parts[4].replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
            let rawPos = Double(parts[5].replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
            let durationSec = rawDur > 1000 ? rawDur / 1000.0 : rawDur

            let nextState = SpotifyState(
                isRunning: true,
                isPlaying: isPlaying,
                trackName: trackName.isEmpty ? "Spotify" : trackName,
                artistName: artistName.isEmpty ? "Listo para reproducir" : artistName,
                artworkURL: artworkURL,
                durationSec: max(0, durationSec),
                positionSec: max(0, rawPos)
            )

            Task { @MainActor in
                guard let self else { return }
                self.state = nextState
                let cachedImg = self.artworkCache[artworkURL]
                self.onUpdate?(nextState, cachedImg)
                if cachedImg == nil && !artworkURL.isEmpty {
                    self.fetchArtwork(urlString: artworkURL)
                }
            }
        }
    }

    func playPause() {
        runCommand("tell application \"Spotify\" to playpause")
    }

    func nextTrack() {
        runCommand("tell application \"Spotify\" to next track")
    }

    func previousTrack() {
        runCommand("tell application \"Spotify\" to previous track")
    }

    func seek(toSeconds seconds: Double) {
        let clamped = max(0, seconds)
        runCommand(String(format: "tell application \"Spotify\" to set player position to %.2f", clamped))
    }

    func openSpotify() {
        let appURL = URL(fileURLWithPath: "/Applications/Spotify.app")
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true
        NSWorkspace.shared.openApplication(at: appURL, configuration: config) { [weak self] _, _ in
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 800_000_000)
                self?.refresh()
            }
        }
    }

    private func runCommand(_ script: String) {
        guard isSpotifyRunning() else {
            openSpotify()
            return
        }
        scriptQueue.async { [weak self] in
            _ = Self.runOsascript(script)
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 140_000_000)
                self?.refresh()
            }
        }
    }

    private func fetchArtwork(urlString: String) {
        guard !inFlightArtworks.contains(urlString), let url = URL(string: urlString) else { return }
        inFlightArtworks.insert(urlString)

        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            let image = data.flatMap { NSImage(data: $0) }
            Task { @MainActor in
                guard let self else { return }
                self.inFlightArtworks.remove(urlString)
                if let image {
                    if self.artworkCache.count >= 16 {
                        self.artworkCache.removeAll()
                    }
                    self.artworkCache[urlString] = image
                    if self.state.artworkURL == urlString {
                        self.onUpdate?(self.state, image)
                    }
                }
            }
        }.resume()
    }

    nonisolated private static func runOsascript(_ script: String) -> String? {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        proc.arguments = ["-e", script]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = Pipe()
        do {
            try proc.run()
            proc.waitUntilExit()
            guard proc.terminationStatus == 0 else { return nil }
            let data = outPipe.fileHandleForReading.readDataToEndOfFile()
            return String(data: data, encoding: .utf8)
        } catch {
            return nil
        }
    }
}

@MainActor
final class TouchBarSpotifyBackView: TouchBarTappableView {
    private let onTap: () -> Void

    init(onTap: @escaping () -> Void) {
        self.onTap = onTap
        super.init(frame: NSRect(x: 0, y: 0, width: 34, height: 28))
        configureDirectTouch()
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 34),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x1A2234).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.16).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let chevron = NSBezierPath()
        chevron.move(to: NSPoint(x: 19.5, y: 19.5))
        chevron.line(to: NSPoint(x: 13.5, y: 14.0))
        chevron.line(to: NSPoint(x: 19.5, y: 8.5))
        chevron.lineWidth = 2.0
        chevron.lineCapStyle = .round
        chevron.lineJoinStyle = .round
        NSColor.white.withAlphaComponent(0.9).setStroke()
        chevron.stroke()
    }

    override func onDirectTap() {
        onTap()
    }
}


@MainActor
final class TouchBarSpotifyTrackView: TouchBarTappableView {
    private var state = SpotifyState()
    private var artwork: NSImage?
    private let onTap: () -> Void

    init(onTap: @escaping () -> Void) {
        self.onTap = onTap
        super.init(frame: NSRect(x: 0, y: 0, width: 194, height: 28))
        configureDirectTouch()
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 194),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(state: SpotifyState, artwork: NSImage?) {
        self.state = state
        self.artwork = artwork
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.12).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let artRect = NSRect(x: 4, y: 3, width: 22, height: 22)
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(roundedRect: artRect, xRadius: 4, yRadius: 4).addClip()
        if let artwork {
            artwork.draw(in: artRect, from: .zero, operation: .sourceOver, fraction: 1.0)
        } else {
            nsColor(hex: 0x1DB954, alpha: 0.22).setFill()
            NSBezierPath(rect: artRect).fill()
            let noteAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 12, weight: .bold),
                .foregroundColor: nsColor(hex: 0x1DB954),
            ]
            ("♫" as NSString).draw(at: NSPoint(x: 9, y: 6.5), withAttributes: noteAttrs)
        }
        NSGraphicsContext.restoreGraphicsState()

        let para = NSMutableParagraphStyle()
        para.lineBreakMode = .byTruncatingTail

        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 10.0, weight: .semibold),
            .foregroundColor: NSColor.white,
            .paragraphStyle: para,
        ]
        let artistAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 8.5, weight: .regular),
            .foregroundColor: NSColor.white.withAlphaComponent(0.60),
            .paragraphStyle: para,
        ]

        (state.trackName as NSString).draw(in: NSRect(x: 31, y: 13.5, width: bounds.width - 37, height: 12.5), withAttributes: titleAttrs)
        (state.artistName as NSString).draw(in: NSRect(x: 31, y: 2.5, width: bounds.width - 37, height: 11.0), withAttributes: artistAttrs)
    }

    override func onDirectTap() {
        onTap()
    }
}


@MainActor
final class TouchBarSpotifyIconButton: TouchBarTappableView {
    enum Kind { case prev, playPause, next }
    private let kind: Kind
    private var isPlaying = false
    private let onTap: () -> Void

    init(kind: Kind, onTap: @escaping () -> Void) {
        self.kind = kind
        self.onTap = onTap
        let w: CGFloat = (kind == .playPause) ? 38 : 32
        super.init(frame: NSRect(x: 0, y: 0, width: w, height: 28))
        configureDirectTouch()
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: w),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func setPlaying(_ playing: Bool) {
        if isPlaying != playing {
            isPlaying = playing
            needsDisplay = true
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        if kind == .playPause {
            nsColor(hex: 0x1DB954).setFill()
            bg.fill()
        } else {
            nsColor(hex: 0x161B2A).setFill()
            bg.fill()
            NSColor.white.withAlphaComponent(0.14).setStroke()
            bg.lineWidth = 0.8
            bg.stroke()
        }

        let symbolName: String
        let tint: NSColor
        switch kind {
        case .prev:
            symbolName = "backward.fill"
            tint = .white
        case .playPause:
            symbolName = isPlaying ? "pause.fill" : "play.fill"
            tint = .black
        case .next:
            symbolName = "forward.fill"
            tint = .white
        }

        if let img = NSImage(systemSymbolName: symbolName, accessibilityDescription: nil) {
            let cfg = NSImage.SymbolConfiguration(pointSize: 12, weight: .semibold)
            let styled = img.withSymbolConfiguration(cfg) ?? img
            let size = NSSize(width: 14, height: 14)
            let targetRect = NSRect(
                x: (bounds.width - size.width) / 2,
                y: (bounds.height - size.height) / 2,
                width: size.width,
                height: size.height
            )
            let tinted = NSImage(size: size, flipped: false) { drawRect in
                styled.draw(in: drawRect)
                tint.set()
                drawRect.fill(using: .sourceAtop)
                return true
            }
            tinted.draw(in: targetRect)
        }
    }

    override func onDirectTap() {
        onTap()
    }
}


@MainActor
final class TouchBarSpotifyScrubberView: NSView {
    private var positionSec: Double = 0
    private var durationSec: Double = 0
    private let onSeek: (Double) -> Void

    init(onSeek: @escaping (Double) -> Void) {
        self.onSeek = onSeek
        super.init(frame: NSRect(x: 0, y: 0, width: 128, height: 28))
        allowedTouchTypes = [.direct]
        wantsLayer = true
        translatesAutoresizingMaskIntoConstraints = false

        let tap = NSClickGestureRecognizer(target: self, action: #selector(handleScrub(_:)))
        tap.allowedTouchTypes = [.direct]
        addGestureRecognizer(tap)

        let pan = NSPanGestureRecognizer(target: self, action: #selector(handleScrub(_:)))
        pan.allowedTouchTypes = [.direct]
        addGestureRecognizer(pan)

        NSLayoutConstraint.activate([
            widthAnchor.constraint(greaterThanOrEqualToConstant: 210),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(position: Double, duration: Double) {
        self.positionSec = position
        self.durationSec = duration
        needsDisplay = true
    }

    @objc private func handleScrub(_ recognizer: NSGestureRecognizer) {
        guard durationSec > 0 else { return }
        let loc = recognizer.location(in: self)
        let trackLeft: CGFloat = 38
        let trackRight: CGFloat = bounds.width - 38
        let trackW = max(20, trackRight - trackLeft)
        let ratio = min(1, max(0, (loc.x - trackLeft) / trackW))
        let targetSec = Double(ratio) * durationSec
        positionSec = targetSec
        needsDisplay = true
        if recognizer.state == .ended || recognizer is NSClickGestureRecognizer {
            onSeek(targetSec)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.12).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let timeAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 8.5, weight: .semibold),
            .foregroundColor: NSColor.white.withAlphaComponent(0.72),
        ]

        let curStr = formatTrackTime(positionSec) as NSString
        curStr.draw(at: NSPoint(x: 6, y: 9), withAttributes: timeAttrs)

        let durStr = formatTrackTime(durationSec) as NSString
        let durSize = durStr.size(withAttributes: timeAttrs)
        durStr.draw(at: NSPoint(x: bounds.width - durSize.width - 6, y: 9), withAttributes: timeAttrs)

        let trackX: CGFloat = 38
        let trackW = max(20, bounds.width - 76)
        let trackRect = NSRect(x: trackX, y: 12.2, width: trackW, height: 3.6)
        NSColor.white.withAlphaComponent(0.16).setFill()
        NSBezierPath(roundedRect: trackRect, xRadius: 1.8, yRadius: 1.8).fill()

        let progress = durationSec > 0 ? min(1, max(0, positionSec / durationSec)) : 0
        let fillW = max(3.6, trackW * CGFloat(progress))
        let fillRect = NSRect(x: trackX, y: 12.2, width: fillW, height: 3.6)
        nsColor(hex: 0x1DB954).setFill()
        NSBezierPath(roundedRect: fillRect, xRadius: 1.8, yRadius: 1.8).fill()

        let knobX = trackX + fillW - 4
        let knobRect = NSRect(x: min(trackX + trackW - 8, max(trackX, knobX)), y: 10, width: 8, height: 8)
        NSColor.white.setFill()
        NSBezierPath(ovalIn: knobRect).fill()
    }
}

@MainActor
final class TouchBarSpotifyLaunchView: TouchBarTappableView {
    private let onTap: () -> Void

    init(onTap: @escaping () -> Void) {
        self.onTap = onTap
        super.init(frame: NSRect(x: 0, y: 0, width: 150, height: 28))
        configureDirectTouch()
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 150),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x1DB954).setFill()
        bg.fill()

        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11, weight: .bold),
            .foregroundColor: NSColor.black,
        ]
        let str = "♫  Abrir Spotify" as NSString
        let size = str.size(withAttributes: attrs)
        str.draw(at: NSPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2), withAttributes: attrs)
    }

    override func onDirectTap() {
        onTap()
    }
}


@MainActor
final class TouchBarSpotifyEqualizerView: NSView {
    private var isPlaying = false
    private var phase: Double = 0
    private var animTimer: Timer?
    private var barHeights: [CGFloat] = [0.22, 0.30, 0.18, 0.26]

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 30, height: 28))
        wantsLayer = true
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 30),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func setActive(_ active: Bool, isPlaying: Bool) {
        self.isPlaying = isPlaying
        if active && isPlaying {
            startAnimation()
        } else {
            stopAnimation()
            barHeights = [0.22, 0.28, 0.20, 0.25]
            needsDisplay = true
        }
    }

    private func startAnimation() {
        guard animTimer == nil else { return }
        animTimer = Timer.scheduledTimer(withTimeInterval: 0.10, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.isPlaying else { return }
                self.phase += 0.45
                self.barHeights = [
                    CGFloat(0.28 + 0.65 * abs(sin(self.phase * 1.1))),
                    CGFloat(0.25 + 0.72 * abs(sin(self.phase * 1.6 + 1.1))),
                    CGFloat(0.30 + 0.68 * abs(cos(self.phase * 1.3 + 0.6))),
                    CGFloat(0.22 + 0.66 * abs(sin(self.phase * 1.9 + 2.2))),
                ]
                self.needsDisplay = true
            }
        }
    }

    func stopAnimation() {
        animTimer?.invalidate()
        animTimer = nil
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.12).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let maxBarH: CGFloat = 16
        let barW: CGFloat = 3.2
        let gap: CGFloat = 2.6
        let totalW = barW * 4 + gap * 3
        let startX = (bounds.width - totalW) / 2
        let baseY: CGFloat = 6

        for i in 0..<4 {
            let h = max(3, maxBarH * barHeights[i])
            let x = startX + CGFloat(i) * (barW + gap)
            let barRect = NSRect(x: x, y: baseY, width: barW, height: h)
            let color = isPlaying ? nsColor(hex: i % 2 == 0 ? 0x1DB954 : 0x34D399) : NSColor.white.withAlphaComponent(0.32)
            color.setFill()
            NSBezierPath(roundedRect: barRect, xRadius: 1.5, yRadius: 1.5).fill()
        }
    }
}

@MainActor
final class TouchBarSpotifyVolumeView: NSView, NSGestureRecognizerDelegate {
    private var volume: Int = 50
    private var isMuted: Bool = false
    private let isExpanded: Bool
    private let onLongPress: (() -> Void)?
    private let volumeQueue = DispatchQueue(label: "com.nova.mousefix.volume.osascript", qos: .userInitiated)
    private var lastSetAt: TimeInterval = 0
    private var lastLongPressAt: TimeInterval = 0
    private var tapRecognizer: NSClickGestureRecognizer?

    init(isExpanded: Bool = false, onLongPress: (() -> Void)? = nil) {
        self.isExpanded = isExpanded
        self.onLongPress = onLongPress
        let initialW: CGFloat = isExpanded ? 600 : 96
        super.init(frame: NSRect(x: 0, y: 0, width: initialW, height: 28))
        allowedTouchTypes = [.direct]
        wantsLayer = true
        translatesAutoresizingMaskIntoConstraints = false

        let tap = NSClickGestureRecognizer(target: self, action: #selector(handleGesture(_:)))
        tap.allowedTouchTypes = [.direct]
        tap.delegate = self
        addGestureRecognizer(tap)
        tapRecognizer = tap

        let pan = NSPanGestureRecognizer(target: self, action: #selector(handleGesture(_:)))
        pan.allowedTouchTypes = [.direct]
        pan.delegate = self
        addGestureRecognizer(pan)

        if !isExpanded && onLongPress != nil {
            let press = NSPressGestureRecognizer(target: self, action: #selector(handleLongPress(_:)))
            press.allowedTouchTypes = [.direct]
            press.numberOfTouchesRequired = 1
            press.minimumPressDuration = 0.35
            press.allowableMovement = 14
            press.delaysPrimaryMouseButtonEvents = false
            press.delegate = self
            addGestureRecognizer(press)
        }

        if isExpanded {
            NSLayoutConstraint.activate([
                widthAnchor.constraint(greaterThanOrEqualToConstant: 320),
                heightAnchor.constraint(equalToConstant: 28),
            ])
        } else {
            NSLayoutConstraint.activate([
                widthAnchor.constraint(equalToConstant: 96),
                heightAnchor.constraint(equalToConstant: 28),
            ])
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    func gestureRecognizer(
        _ gestureRecognizer: NSGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: NSGestureRecognizer
    ) -> Bool {
        return true
    }

    func syncState(volume: Int, isMuted: Bool) {
        self.volume = volume
        self.isMuted = isMuted
        needsDisplay = true
    }

    var currentVolumeState: (Int, Bool) { (volume, isMuted) }

    func refresh() {
        volumeQueue.async { [weak self] in
            guard let out = Self.runOsascript("output volume of (get volume settings) & \",\" & output muted of (get volume settings)") else {
                return
            }
            let parts = out.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: ",")
            guard parts.count >= 2 else { return }
            let vol = Int(parts[0].trimmingCharacters(in: .whitespacesAndNewlines)) ?? 50
            let muted = parts[1].trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "true"
            Task { @MainActor in
                guard let self else { return }
                if Date.timeIntervalSinceReferenceDate - self.lastSetAt > 0.5 {
                    self.volume = min(100, max(0, vol))
                    self.isMuted = muted
                    self.needsDisplay = true
                }
            }
        }
    }

    @objc private func handleLongPress(_ recognizer: NSPressGestureRecognizer) {
        guard recognizer.state == .began else { return }
        lastLongPressAt = Date.timeIntervalSinceReferenceDate
        if let tap = tapRecognizer {
            tap.isEnabled = false
            tap.isEnabled = true
        }
        onLongPress?()
    }

    @objc private func handleGesture(_ recognizer: NSGestureRecognizer) {
        if Date.timeIntervalSinceReferenceDate - lastLongPressAt < 0.6 { return }
        let loc = recognizer.location(in: self)

        if recognizer is NSClickGestureRecognizer && loc.x < 28 {
            isMuted.toggle()
            lastSetAt = Date.timeIntervalSinceReferenceDate
            needsDisplay = true
            let nextMuted = isMuted
            volumeQueue.async {
                _ = Self.runOsascript("set volume output muted \(nextMuted)")
            }
            return
        }

        let sliderLeft: CGFloat = 30
        let sliderRight: CGFloat = isExpanded ? bounds.width - 46 : bounds.width - 8
        let sliderW = max(20, sliderRight - sliderLeft)
        let ratio = min(1, max(0, (loc.x - sliderLeft) / sliderW))
        let newVol = Int((ratio * 100).rounded())

        volume = newVol
        if newVol > 0 && isMuted { isMuted = false }
        lastSetAt = Date.timeIntervalSinceReferenceDate
        needsDisplay = true

        if recognizer.state == .ended || recognizer is NSClickGestureRecognizer {
            volumeQueue.async {
                _ = Self.runOsascript("set volume output volume \(newVol)")
            }
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(isExpanded ? 0.22 : 0.12).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let symbolName = isMuted || volume == 0 ? "speaker.slash.fill" : (volume < 45 ? "speaker.wave.1.fill" : "speaker.wave.2.fill")
        let iconTint = isMuted ? nsColor(hex: 0xF43F5E) : nsColor(hex: 0x38BDF8)
        if let img = NSImage(systemSymbolName: symbolName, accessibilityDescription: "Volumen") {
            let cfg = NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
            let styled = img.withSymbolConfiguration(cfg) ?? img
            let size = NSSize(width: 14, height: 14)
            let target = NSRect(x: 8, y: 7, width: size.width, height: size.height)
            let tinted = NSImage(size: size, flipped: false) { r in
                styled.draw(in: r)
                iconTint.set()
                r.fill(using: .sourceAtop)
                return true
            }
            tinted.draw(in: target)
        }

        let trackX: CGFloat = 30
        let rightMargin: CGFloat = isExpanded ? 46 : 8
        let trackW = max(20, bounds.width - trackX - rightMargin)
        let trackH: CGFloat = isExpanded ? 5.0 : 3.6
        let trackY: CGFloat = (bounds.height - trackH) / 2
        let trackRect = NSRect(x: trackX, y: trackY, width: trackW, height: trackH)
        NSColor.white.withAlphaComponent(0.16).setFill()
        NSBezierPath(roundedRect: trackRect, xRadius: trackH / 2, yRadius: trackH / 2).fill()

        let pct = isMuted ? 0 : CGFloat(volume) / 100.0
        let fillW = max(trackH, trackW * pct)
        let fillRect = NSRect(x: trackX, y: trackY, width: fillW, height: trackH)
        (isMuted ? nsColor(hex: 0xF43F5E) : nsColor(hex: 0x38BDF8)).setFill()
        NSBezierPath(roundedRect: fillRect, xRadius: trackH / 2, yRadius: trackH / 2).fill()

        let knobSize: CGFloat = isExpanded ? 11 : 8
        let knobX = trackX + fillW - (knobSize / 2)
        let knobRect = NSRect(
            x: min(trackX + trackW - knobSize, max(trackX, knobX)),
            y: (bounds.height - knobSize) / 2,
            width: knobSize,
            height: knobSize
        )
        NSColor.white.setFill()
        NSBezierPath(ovalIn: knobRect).fill()

        if isExpanded {
            let pctStr = (isMuted ? "Mute" : "\(volume)%") as NSString
            let pctAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .bold),
                .foregroundColor: isMuted ? nsColor(hex: 0xF43F5E) : nsColor(hex: 0x38BDF8),
            ]
            let size = pctStr.size(withAttributes: pctAttrs)
            pctStr.draw(at: NSPoint(x: bounds.width - size.width - 10, y: 7.5), withAttributes: pctAttrs)
        }
    }

    nonisolated private static func runOsascript(_ script: String) -> String? {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        proc.arguments = ["-e", script]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = Pipe()
        do {
            try proc.run()
            proc.waitUntilExit()
            guard proc.terminationStatus == 0 else { return nil }
            let data = outPipe.fileHandleForReading.readDataToEndOfFile()
            return String(data: data, encoding: .utf8)
        } catch {
            return nil
        }
    }
}

@MainActor
final class TouchBarEqMacButtonView: TouchBarTappableView {
    private let onTap: () -> Void

    init(onTap: @escaping () -> Void) {
        self.onTap = onTap
        super.init(frame: NSRect(x: 0, y: 0, width: 34, height: 28))
        configureDirectTouch()
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 34),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        NSColor.white.withAlphaComponent(0.14).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 9.5, weight: .bold),
            .foregroundColor: nsColor(hex: 0xA78BFA),
        ]
        let str = "EQ" as NSString
        let size = str.size(withAttributes: attrs)
        str.draw(at: NSPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2), withAttributes: attrs)
    }

    override func onDirectTap() {
        onTap()
    }
}

// MARK: - Tendedero (Screenshots Clothesline + Touch Bar)

struct TendederoItem: Identifiable {
    let id: String
    let url: URL?
    let text: String?
    let modifiedAt: Date
    let thumbnail: NSImage
}

@MainActor
final class TendederoManager {
    private(set) var items: [TendederoItem] = []
    private var clipboardItems: [TendederoItem] = []
    private var thumbCache: [String: (Date, NSImage)] = [:]
    private var watchers: [DispatchSourceFileSystemObject] = []
    private var fileDescriptors: [Int32] = []
    private var reloadWorkItem: DispatchWorkItem?
    private var pasteboardTimer: Timer?
    private var lastPasteboardChangeCount: Int = NSPasteboard.general.changeCount
    private var knownIds = Set<String>()
    private var hasCompletedInitialScan = false

    var onChange: (([TendederoItem], Bool) -> Void)?

    private let allowedExtensions = Set(["png", "jpg", "jpeg", "webp", "heic"])
    private lazy var tendederoScreenshotsDir: String = {
        (NSHomeDirectory() as NSString).appendingPathComponent("Library/Application Support/Tendedero/Screenshots")
    }()

    func start() {
        stop()
        try? FileManager.default.createDirectory(atPath: tendederoScreenshotsDir, withIntermediateDirectories: true)
        let dirs = watchedDirectories()
        for dir in dirs {
            let fd = open(dir.path, O_EVTONLY)
            guard fd >= 0 else { continue }
            fileDescriptors.append(fd)
            let source = DispatchSource.makeFileSystemObjectSource(
                fileDescriptor: fd,
                eventMask: [.write, .rename, .delete],
                queue: .main
            )
            source.setEventHandler { [weak self] in
                self?.scheduleReload()
            }
            source.resume()
            watchers.append(source)
        }
        reloadNow()
        lastPasteboardChangeCount = NSPasteboard.general.changeCount
        pasteboardTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.checkPasteboard()
            }
        }
    }

    func stop() {
        pasteboardTimer?.invalidate()
        pasteboardTimer = nil
        reloadWorkItem?.cancel()
        reloadWorkItem = nil
        for w in watchers { w.cancel() }
        watchers.removeAll()
        for fd in fileDescriptors { close(fd) }
        fileDescriptors.removeAll()
    }

    private func scheduleReload() {
        reloadWorkItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            self?.reloadNow()
        }
        reloadWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: item)
    }

    private func watchedDirectories() -> [URL] {
        var dirs: [URL] = []
        var seenPaths = Set<String>()

        func addDir(_ url: URL) {
            let std = url.standardizedFileURL
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: std.path, isDirectory: &isDir), isDir.boolValue {
                if !seenPaths.contains(std.path) {
                    seenPaths.insert(std.path)
                    dirs.append(std)
                }
            }
        }

        if let scLocation = UserDefaults(suiteName: "com.apple.screencapture")?.string(forKey: "location"),
           !scLocation.isEmpty
        {
            let expanded = (scLocation as NSString).expandingTildeInPath
            addDir(URL(fileURLWithPath: expanded))
        }

        let tendederoDir = tendederoScreenshotsDir
        addDir(URL(fileURLWithPath: tendederoDir))

        let desktopDir = (NSHomeDirectory() as NSString).appendingPathComponent("Desktop")
        addDir(URL(fileURLWithPath: desktopDir))

        return dirs
    }

    func reloadNow() {
        let fm = FileManager.default
        let desktopPath = ((NSHomeDirectory() as NSString).appendingPathComponent("Desktop") as NSString).standardizingPath
        let tendederoInternalPath = (tendederoScreenshotsDir as NSString).standardizingPath
        let cutoff = Date().addingTimeInterval(-86400) // 1 día (24 horas)
        var found: [TendederoItem] = []

        for dir in watchedDirectories() {
            let dirStdPath = dir.standardizedFileURL.path
            let isDesktop = dirStdPath == desktopPath
            let isInternalTendedero = dirStdPath == tendederoInternalPath
            guard let urls = try? fm.contentsOfDirectory(
                at: dir,
                includingPropertiesForKeys: [.contentModificationDateKey, .isRegularFileKey],
                options: [.skipsHiddenFiles]
            ) else { continue }

            for url in urls {
                let ext = url.pathExtension.lowercased()
                guard allowedExtensions.contains(ext) else { continue }
                if isDesktop {
                    let name = url.lastPathComponent.lowercased()
                    guard name.hasPrefix("captura") || name.hasPrefix("screenshot") || name.hasPrefix("screen shot") else {
                        continue
                    }
                }
                guard let rv = try? url.resourceValues(forKeys: [.contentModificationDateKey, .isRegularFileKey]),
                      rv.isRegularFile == true
                else { continue }

                let modDate = rv.contentModificationDate ?? Date.distantPast
                if modDate < cutoff {
                    if isInternalTendedero {
                        try? fm.removeItem(at: url)
                        thumbCache.removeValue(forKey: url.path)
                    }
                    continue
                }
                let id = url.path
                let thumb: NSImage
                if let cached = thumbCache[id], cached.0 == modDate {
                    thumb = cached.1
                } else if let img = NSImage(contentsOf: url) {
                    thumb = Self.makeThumbnail(from: img, maxSize: NSSize(width: 160, height: 120))
                    thumbCache[id] = (modDate, thumb)
                } else {
                    continue
                }

                found.append(TendederoItem(id: id, url: url, text: nil, modifiedAt: modDate, thumbnail: thumb))
            }
        }

        clipboardItems = clipboardItems.filter { $0.modifiedAt >= cutoff }
        found.append(contentsOf: clipboardItems)
        found.sort { $0.modifiedAt > $1.modifiedAt }

        let nextIds = Set(found.map { $0.id })
        let hasNew = hasCompletedInitialScan && !nextIds.subtracting(knownIds).isEmpty
        knownIds = nextIds
        hasCompletedInitialScan = true
        items = found
        writeWebIndex(found)
        onChange?(items, hasNew)
    }

    private func writeWebIndex(_ list: [TendederoItem]) {
        let baseDir = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Application Support/Tendedero")
        try? FileManager.default.createDirectory(atPath: baseDir, withIntermediateDirectories: true)
        let indexPath = (baseDir as NSString).appendingPathComponent("index.json")
        let payload: [[String: Any]] = list.prefix(24).map { item in
            var dict: [String: Any] = [
                "id": item.id,
                "type": item.text != nil ? "text" : "image",
                "modifiedAt": Int64(item.modifiedAt.timeIntervalSince1970 * 1000)
            ]
            if let t = item.text {
                dict["text"] = String(t.prefix(600))
            }
            if let u = item.url {
                dict["filePath"] = u.path
                dict["fileName"] = u.lastPathComponent
            }
            return dict
        }
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: URL(fileURLWithPath: indexPath), options: .atomic)
        }
    }

    func copyToClipboard(_ item: TendederoItem) {
        let pb = NSPasteboard.general
        pb.clearContents()
        if let text = item.text {
            pb.setString(text, forType: .string)
        } else {
            var objs: [NSPasteboardWriting] = []
            if let url = item.url, let fullImg = NSImage(contentsOf: url) {
                objs.append(fullImg)
            } else {
                objs.append(item.thumbnail)
            }
            if let url = item.url {
                objs.append(url as NSURL)
            }
            pb.writeObjects(objs)
        }
        lastPasteboardChangeCount = pb.changeCount
    }

    func deleteItem(_ item: TendederoItem) {
        if let url = item.url {
            try? FileManager.default.trashItem(at: url, resultingItemURL: nil)
            thumbCache.removeValue(forKey: item.id)
        } else {
            clipboardItems.removeAll { $0.id == item.id }
        }
        reloadNow()
    }

    func clearAll() {
        for item in items {
            if let url = item.url {
                try? FileManager.default.trashItem(at: url, resultingItemURL: nil)
                thumbCache.removeValue(forKey: item.id)
            }
        }
        clipboardItems.removeAll()
        reloadNow()
    }

    func markPasteboardHandled() {
        lastPasteboardChangeCount = NSPasteboard.general.changeCount
    }

    private func checkPasteboard() {
        let pb = NSPasteboard.general
        guard pb.changeCount != lastPasteboardChangeCount else { return }
        lastPasteboardChangeCount = pb.changeCount

        let hasFileURL = pb.types?.contains(.fileURL) == true
        if !hasFileURL, let pngData = Self.extractImagePNGData(from: pb) {
            try? FileManager.default.createDirectory(atPath: tendederoScreenshotsDir, withIntermediateDirectories: true)
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd_HH-mm-ss-SSS"
            let filePath = (tendederoScreenshotsDir as NSString).appendingPathComponent("Captura_clip_\(formatter.string(from: Date())).png")
            if (try? pngData.write(to: URL(fileURLWithPath: filePath), options: .atomic)) != nil {
                reloadNow()
                return
            }
        }

        if let str = pb.string(forType: .string) {
            let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return }
            if clipboardItems.first?.text == str { return }
            let thumb = Self.makeTextThumbnail(from: trimmed, size: NSSize(width: 160, height: 120))
            let item = TendederoItem(
                id: "clip-text-\(UUID().uuidString)",
                url: nil,
                text: str,
                modifiedAt: Date(),
                thumbnail: thumb
            )
            clipboardItems.insert(item, at: 0)
            if clipboardItems.count > 12 {
                clipboardItems = Array(clipboardItems.prefix(12))
            }
            reloadNow()
        }
    }

    private static func makeTextThumbnail(from text: String, size: NSSize) -> NSImage {
        let img = NSImage(size: size)
        img.lockFocus()
        nsColor(hex: 0x0F172A).setFill()
        NSBezierPath(rect: NSRect(origin: .zero, size: size)).fill()

        let badgeRect = NSRect(x: 8, y: size.height - 22, width: 38, height: 14)
        nsColor(hex: 0x22D3EE, alpha: 0.18).setFill()
        NSBezierPath(roundedRect: badgeRect, xRadius: 4, yRadius: 4).fill()
        let badgeAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 8.5, weight: .bold),
            .foregroundColor: nsColor(hex: 0x22D3EE),
        ]
        ("TXT" as NSString).draw(at: NSPoint(x: 17, y: size.height - 20), withAttributes: badgeAttrs)

        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byTruncatingTail
        let textAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedSystemFont(ofSize: 10.5, weight: .regular),
            .foregroundColor: NSColor.white.withAlphaComponent(0.9),
            .paragraphStyle: paragraph,
        ]
        let textRect = NSRect(x: 8, y: 8, width: size.width - 16, height: size.height - 34)
        (text as NSString).draw(with: textRect, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: textAttrs)
        img.unlockFocus()
        return img
    }

    private static func extractImagePNGData(from pb: NSPasteboard) -> Data? {
        if let directPng = pb.data(forType: .png), !directPng.isEmpty {
            return directPng
        }
        guard pb.canReadObject(forClasses: [NSImage.self], options: nil),
              let image = NSImage(pasteboard: pb),
              image.size.width > 0 && image.size.height > 0,
              let tiff = image.tiffRepresentation,
              let rep = NSBitmapImageRep(data: tiff)
        else { return nil }
        return rep.representation(using: .png, properties: [:])
    }

    private static func makeThumbnail(from image: NSImage, maxSize: NSSize) -> NSImage {
        let srcSize = image.size
        guard srcSize.width > 0 && srcSize.height > 0 else { return image }
        let scale = min(maxSize.width / srcSize.width, maxSize.height / srcSize.height, 1.0)
        let target = NSSize(width: max(1, srcSize.width * scale), height: max(1, srcSize.height * scale))
        return NSImage(size: target, flipped: false) { rect in
            NSGraphicsContext.current?.imageInterpolation = .high
            image.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1.0)
            return true
        }
    }
}

@MainActor
final class TouchBarTendederoButtonView: TouchBarTappableView {
    private var count: Int = 0
    private let onTap: () -> Void
    private let onLongPress: (() -> Void)?

    init(onTap: @escaping () -> Void, onLongPress: (() -> Void)? = nil) {
        self.onTap = onTap
        self.onLongPress = onLongPress
        super.init(frame: NSRect(x: 0, y: 0, width: 42, height: 28))
        configureDirectTouch(enableLongPress: onLongPress != nil)
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 42),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(count: Int) {
        if self.count != count {
            self.count = count
            needsDisplay = true
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x161B2A).setFill()
        bg.fill()
        let border = count > 0 ? nsColor(hex: 0x22D3EE, alpha: 0.45) : NSColor.white.withAlphaComponent(0.14)
        border.setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        let iconTint = count > 0 ? nsColor(hex: 0x22D3EE) : NSColor.white.withAlphaComponent(0.75)
        if let img = NSImage(systemSymbolName: "photo.on.rectangle.angled", accessibilityDescription: "Capturas") {
            let cfg = NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
            let styled = img.withSymbolConfiguration(cfg) ?? img
            let size = NSSize(width: 15, height: 14)
            let target = NSRect(x: count > 0 ? 6 : (bounds.width - size.width) / 2, y: 7, width: size.width, height: size.height)
            let tinted = NSImage(size: size, flipped: false) { r in
                styled.draw(in: r)
                iconTint.set()
                r.fill(using: .sourceAtop)
                return true
            }
            tinted.draw(in: target)
        }

        if count > 0 {
            let badgeStr = "\(count)" as NSString
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedDigitSystemFont(ofSize: 9.5, weight: .bold),
                .foregroundColor: nsColor(hex: 0x34D399),
            ]
            let size = badgeStr.size(withAttributes: attrs)
            badgeStr.draw(at: NSPoint(x: bounds.width - size.width - 6, y: 8.5), withAttributes: attrs)
        }
    }

    override func onDirectTap() {
        onTap()
    }

    override func onDirectLongPress() {
        onLongPress?()
    }
}

@MainActor
final class TouchBarTendederoThumbView: TouchBarTappableView {
    private let item: TendederoItem
    private let onTapCopy: (TendederoItem) -> Void
    private let onLongPressDelete: (TendederoItem) -> Void
    private var showCopiedFlash = false

    init(
        item: TendederoItem,
        onTapCopy: @escaping (TendederoItem) -> Void,
        onLongPressDelete: @escaping (TendederoItem) -> Void
    ) {
        self.item = item
        self.onTapCopy = onTapCopy
        self.onLongPressDelete = onLongPressDelete
        super.init(frame: NSRect(x: 0, y: 0, width: 48, height: 28))
        configureDirectTouch(enableLongPress: true)
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 48),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        NSGraphicsContext.saveGraphicsState()
        let clipPath = NSBezierPath(roundedRect: rect, xRadius: 5, yRadius: 5)
        clipPath.addClip()
        nsColor(hex: 0x161B2A).setFill()
        NSBezierPath(rect: rect).fill()
        item.thumbnail.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1.0)

        if showCopiedFlash {
            nsColor(hex: 0x10B981, alpha: 0.55).setFill()
            NSBezierPath(rect: rect).fill()
            let checkAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 13, weight: .black),
                .foregroundColor: NSColor.white,
            ]
            let check = "✓" as NSString
            let size = check.size(withAttributes: checkAttrs)
            check.draw(at: NSPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2), withAttributes: checkAttrs)
        }
        NSGraphicsContext.restoreGraphicsState()

        let stroke = showCopiedFlash ? nsColor(hex: 0x34D399) : NSColor.white.withAlphaComponent(0.22)
        stroke.setStroke()
        clipPath.lineWidth = 1.0
        clipPath.stroke()
    }

    override func onDirectTap() {
        showCopiedFlash = true
        needsDisplay = true
        onTapCopy(item)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            self?.showCopiedFlash = false
            self?.needsDisplay = true
        }
    }

    override func onDirectLongPress() {
        onLongPressDelete(item)
    }
}

@MainActor
final class TouchBarTendederoClearButtonView: TouchBarTappableView {
    private let onTap: () -> Void

    init(onTap: @escaping () -> Void) {
        self.onTap = onTap
        super.init(frame: NSRect(x: 0, y: 0, width: 32, height: 28))
        configureDirectTouch()
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 32),
            heightAnchor.constraint(equalToConstant: 28),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 1)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        nsColor(hex: 0x26151E).setFill()
        bg.fill()
        nsColor(hex: 0xF43F5E, alpha: 0.45).setStroke()
        bg.lineWidth = 0.8
        bg.stroke()

        if let img = NSImage(systemSymbolName: "trash.fill", accessibilityDescription: "Vaciar") {
            let cfg = NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
            let styled = img.withSymbolConfiguration(cfg) ?? img
            let size = NSSize(width: 13, height: 14)
            let target = NSRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height)
            let tinted = NSImage(size: size, flipped: false) { r in
                styled.draw(in: r)
                nsColor(hex: 0xF43F5E).set()
                r.fill(using: .sourceAtop)
                return true
            }
            tinted.draw(in: target)
        }
    }

    override func onDirectTap() {
        onTap()
    }
}

@MainActor
final class TendederoMenuStatusView: NSView {
    private var count: Int = 0
    private var isOpen = false
    private var isHovered = false
    private var trackingArea: NSTrackingArea?
    var onClick: (() -> Void)?
    var onHover: (() -> Void)?

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 42, height: 22))
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(count: Int, isOpen: Bool) {
        self.count = count
        self.isOpen = isOpen
        needsDisplay = true
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingArea { removeTrackingArea(existing) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(area)
        trackingArea = area
    }

    override func mouseEntered(with event: NSEvent) { isHovered = true; needsDisplay = true; onHover?() }
    override func mouseExited(with event: NSEvent) { isHovered = false; needsDisplay = true }
    override func mouseDown(with event: NSEvent) { onClick?() }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 1, dy: 1.5)
        let path = NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6)
        let bg = isHovered ? nsColor(hex: 0x1A2033, alpha: 0.96) : nsColor(hex: 0x0E121E, alpha: 0.88)
        bg.setFill()
        path.fill()
        let border = isOpen ? nsColor(hex: 0x22D3EE, alpha: 0.75) : NSColor.white.withAlphaComponent(0.14)
        border.setStroke()
        path.lineWidth = 0.85
        path.stroke()

        let tint = count > 0 ? nsColor(hex: 0x22D3EE) : NSColor.white.withAlphaComponent(0.65)
        if let img = NSImage(systemSymbolName: "paperclip", accessibilityDescription: "Tendedero") {
            let cfg = NSImage.SymbolConfiguration(pointSize: 10, weight: .semibold)
            let styled = img.withSymbolConfiguration(cfg) ?? img
            let size = NSSize(width: 12, height: 12)
            let target = NSRect(x: 6, y: 5, width: size.width, height: size.height)
            let tinted = NSImage(size: size, flipped: false) { r in
                styled.draw(in: r)
                tint.set()
                r.fill(using: .sourceAtop)
                return true
            }
            tinted.draw(in: target)
        }

        let str = "\(count)" as NSString
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 10.0, weight: .bold),
            .foregroundColor: count > 0 ? nsColor(hex: 0x34D399) : NSColor.white.withAlphaComponent(0.60),
        ]
        let size = str.size(withAttributes: attrs)
        str.draw(at: NSPoint(x: bounds.width - size.width - 6, y: 5.2), withAttributes: attrs)
    }
}

@MainActor
final class ClotheslineCardView: NSView, NSDraggingSource {
    private let item: TendederoItem
    private let cardSize: NSSize
    private let onCopy: (TendederoItem) -> Void
    private let onDelete: (TendederoItem) -> Void
    private let onHoverChanged: ((TendederoItem, NSView, Bool) -> Void)?
    private var isHovered = false
    private var showCopied = false
    private var trackingArea: NSTrackingArea?
    private var dragStartPoint: NSPoint?
    private var didDrag = false

    init(
        item: TendederoItem,
        cardSize: NSSize = NSSize(width: 92, height: 74),
        onCopy: @escaping (TendederoItem) -> Void,
        onDelete: @escaping (TendederoItem) -> Void,
        onHoverChanged: ((TendederoItem, NSView, Bool) -> Void)? = nil
    ) {
        self.item = item
        self.cardSize = cardSize
        self.onCopy = onCopy
        self.onDelete = onDelete
        self.onHoverChanged = onHoverChanged
        super.init(frame: NSRect(origin: .zero, size: cardSize))
        wantsLayer = true
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: cardSize.width),
            heightAnchor.constraint(equalToConstant: cardSize.height),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingArea { removeTrackingArea(existing) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(area)
        trackingArea = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        needsDisplay = true
        onHoverChanged?(item, self, true)
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        needsDisplay = true
        onHoverChanged?(item, self, false)
    }

    override func mouseDown(with event: NSEvent) {
        let loc = convert(event.locationInWindow, from: nil)
        // Top-right delete button zone when hovered
        if isHovered && loc.x >= bounds.width - 20 && loc.y >= bounds.height - 24 {
            onHoverChanged?(item, self, false)
            onDelete(item)
            return
        }
        dragStartPoint = loc
        didDrag = false
    }

    override func mouseDragged(with event: NSEvent) {
        guard let start = dragStartPoint, !didDrag else { return }
        let loc = convert(event.locationInWindow, from: nil)
        if hypot(loc.x - start.x, loc.y - start.y) > 5 {
            didDrag = true
            onHoverChanged?(item, self, false)
            let writer: NSPasteboardWriting = (item.url as NSURL?) ?? ((item.text ?? "") as NSString)
            let dragItem = NSDraggingItem(pasteboardWriter: writer)
            dragItem.setDraggingFrame(NSRect(x: 8, y: 4, width: cardSize.width - 16, height: cardSize.height - 20), contents: item.thumbnail)
            beginDraggingSession(with: [dragItem], event: event, source: self)
        }
    }

    override func mouseUp(with event: NSEvent) {
        if !didDrag && dragStartPoint != nil {
            onCopy(item)
            showCopied = true
            needsDisplay = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { [weak self] in
                self?.showCopied = false
                self?.needsDisplay = true
            }
        }
        dragStartPoint = nil
        didDrag = false
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        return context == .outsideApplication ? .copy : .every
    }

    override func draw(_ dirtyRect: NSRect) {
        // Clothespin connector at top center
        let pinRect = NSRect(x: (bounds.width - 6) / 2, y: bounds.height - 13, width: 6, height: 11)
        nsColor(hex: 0xFBBF24).setFill()
        NSBezierPath(roundedRect: pinRect, xRadius: 2, yRadius: 2).fill()

        let inset: CGFloat = isHovered ? 2 : 5
        let cardRect = NSRect(x: inset, y: 4, width: bounds.width - inset * 2, height: bounds.height - 15)
        let cardPath = NSBezierPath(roundedRect: cardRect, xRadius: 8, yRadius: 8)

        NSGraphicsContext.saveGraphicsState()
        cardPath.addClip()
        nsColor(hex: 0x0B0F19, alpha: 0.96).setFill()
        NSBezierPath(rect: cardRect).fill()
        item.thumbnail.draw(in: cardRect.insetBy(dx: 2, dy: 2), from: .zero, operation: .sourceOver, fraction: 1.0)

        if showCopied {
            nsColor(hex: 0x10B981, alpha: 0.72).setFill()
            NSBezierPath(rect: cardRect).fill()
            let txt = "✓ Copiado" as NSString
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 10, weight: .bold),
                .foregroundColor: NSColor.white,
            ]
            let s = txt.size(withAttributes: attrs)
            txt.draw(at: NSPoint(x: cardRect.midX - s.width / 2, y: cardRect.midY - s.height / 2), withAttributes: attrs)
        }
        NSGraphicsContext.restoreGraphicsState()

        let stroke = showCopied ? nsColor(hex: 0x34D399) : (isHovered ? nsColor(hex: 0x22D3EE) : NSColor.white.withAlphaComponent(0.24))
        stroke.setStroke()
        cardPath.lineWidth = isHovered ? 1.5 : 1.0
        cardPath.stroke()

        if isHovered {
            let delRect = NSRect(x: bounds.width - 19, y: bounds.height - 23, width: 15, height: 15)
            nsColor(hex: 0xF43F5E).setFill()
            NSBezierPath(ovalIn: delRect).fill()
            let xAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 9.5, weight: .bold),
                .foregroundColor: NSColor.white,
            ]
            let xStr = "×" as NSString
            let xs = xStr.size(withAttributes: xAttrs)
            xStr.draw(at: NSPoint(x: delRect.midX - xs.width / 2, y: delRect.midY - xs.height / 2 - 0.5), withAttributes: xAttrs)
        }
    }
}

@MainActor
final class ClotheslineRopeCanvasView: NSView {
    let cardsStack = NSStackView()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        cardsStack.orientation = .horizontal
        cardsStack.spacing = 6
        cardsStack.edgeInsets = NSEdgeInsets(top: 10, left: 16, bottom: 4, right: 16)
        cardsStack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(cardsStack)
        NSLayoutConstraint.activate([
            cardsStack.topAnchor.constraint(equalTo: topAnchor),
            cardsStack.bottomAnchor.constraint(equalTo: bottomAnchor),
            cardsStack.centerXAnchor.constraint(equalTo: centerXAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        // Subtle pill backdrop + curved clothesline rope at top
        let ropeY = bounds.height - 4
        let rope = NSBezierPath()
        rope.move(to: NSPoint(x: 8, y: ropeY))
        rope.curve(
            to: NSPoint(x: bounds.width - 8, y: ropeY),
            controlPoint1: NSPoint(x: bounds.width * 0.3, y: ropeY - 6),
            controlPoint2: NSPoint(x: bounds.width * 0.7, y: ropeY - 6)
        )
        NSColor.white.withAlphaComponent(0.55).setStroke()
        rope.lineWidth = 1.6
        rope.stroke()
    }
}

@MainActor
final class ClotheslineOverflowCardView: NSView {
    private let totalCount: Int
    private let preview: NSImage
    private let onClick: () -> Void
    private var trackingArea: NSTrackingArea?
    private var isHovered = false

    init(totalCount: Int, preview: NSImage, onClick: @escaping () -> Void) {
        self.totalCount = totalCount
        self.preview = preview
        self.onClick = onClick
        super.init(frame: NSRect(x: 0, y: 0, width: 92, height: 74))
        wantsLayer = true
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 92),
            heightAnchor.constraint(equalToConstant: 74),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingArea { removeTrackingArea(existing) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(area)
        trackingArea = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        let loc = convert(event.locationInWindow, from: nil)
        if bounds.contains(loc) {
            onClick()
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        // Subtle stacked card behind
        let backRect = NSRect(x: 11, y: 1, width: 70, height: 50)
        let backPath = NSBezierPath(roundedRect: backRect, xRadius: 7, yRadius: 7)
        nsColor(hex: 0x1E293B, alpha: 0.9).setFill()
        backPath.fill()
        NSColor.white.withAlphaComponent(0.18).setStroke()
        backPath.lineWidth = 1
        backPath.stroke()

        // Front card
        let cardRect = NSRect(x: 8, y: 4, width: 76, height: 54)
        NSGraphicsContext.saveGraphicsState()
        let clip = NSBezierPath(roundedRect: cardRect, xRadius: 7, yRadius: 7)
        clip.addClip()
        preview.draw(in: cardRect, from: .zero, operation: .sourceOver, fraction: 0.45)
        nsColor(hex: 0x0B1120, alpha: 0.62).setFill()
        NSBezierPath(rect: cardRect).fill()
        NSGraphicsContext.restoreGraphicsState()

        let border = isHovered ? nsColor(hex: 0x22D3EE) : NSColor.white.withAlphaComponent(0.28)
        border.setStroke()
        clip.lineWidth = isHovered ? 1.5 : 1.0
        clip.stroke()

        let label = "5+" as NSString
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 16, weight: .bold),
            .foregroundColor: nsColor(hex: 0x22D3EE),
        ]
        let sz = label.size(withAttributes: attrs)
        label.draw(at: NSPoint(x: cardRect.midX - sz.width / 2, y: cardRect.midY - sz.height / 2 + 5), withAttributes: attrs)

        let sub = "Ver \(totalCount)" as NSString
        let subAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 9.5, weight: .semibold),
            .foregroundColor: NSColor.white.withAlphaComponent(0.75),
        ]
        let ssz = sub.size(withAttributes: subAttrs)
        sub.draw(at: NSPoint(x: cardRect.midX - ssz.width / 2, y: cardRect.minY + 5), withAttributes: subAttrs)
    }
}

@MainActor
final class TendederoZoomPreviewView: NSView {
    private var image: NSImage?
    private var textContent: String?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(image: NSImage?, text: String?) {
        self.image = image
        self.textContent = text
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let outer = bounds.insetBy(dx: 2, dy: 2)
        let path = NSBezierPath(roundedRect: outer, xRadius: 12, yRadius: 12)
        nsColor(hex: 0x0B0F19, alpha: 0.98).setFill()
        path.fill()

        NSGraphicsContext.saveGraphicsState()
        let contentRect = outer.insetBy(dx: 8, dy: 8)
        NSBezierPath(roundedRect: contentRect, xRadius: 8, yRadius: 8).addClip()
        if let textContent, !textContent.isEmpty {
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedSystemFont(ofSize: 12.5, weight: .regular),
                .foregroundColor: NSColor.white.withAlphaComponent(0.92),
            ]
            (textContent as NSString).draw(in: contentRect.insetBy(dx: 6, dy: 6), withAttributes: attrs)
        } else if let image {
            image.draw(in: contentRect, from: .zero, operation: .sourceOver, fraction: 1.0)
        }
        NSGraphicsContext.restoreGraphicsState()

        nsColor(hex: 0x22D3EE, alpha: 0.75).setStroke()
        path.lineWidth = 1.4
        path.stroke()
    }
}

@MainActor
final class TendederoAllModalContainerView: NSView {
    let titleLabel = NSTextField(labelWithString: "Todas las capturas")
    let closeButton = NSButton(title: "✕", target: nil, action: nil)
    let scrollView = NSScrollView()
    let gridContainer = NSView()
    var onClose: (() -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true

        titleLabel.font = NSFont.systemFont(ofSize: 13.5, weight: .bold)
        titleLabel.textColor = .white
        titleLabel.translatesAutoresizingMaskIntoConstraints = false

        closeButton.bezelStyle = .rounded
        closeButton.isBordered = false
        closeButton.font = NSFont.systemFont(ofSize: 13, weight: .bold)
        closeButton.contentTintColor = NSColor.white.withAlphaComponent(0.7)
        closeButton.target = self
        closeButton.action = #selector(handleClose)
        closeButton.translatesAutoresizingMaskIntoConstraints = false

        scrollView.hasVerticalScroller = true
        scrollView.drawsBackground = false
        scrollView.borderType = .noBorder
        scrollView.translatesAutoresizingMaskIntoConstraints = false

        gridContainer.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = gridContainer

        addSubview(titleLabel)
        addSubview(closeButton)
        addSubview(scrollView)

        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(equalTo: topAnchor, constant: 14),
            titleLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),

            closeButton.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            closeButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            closeButton.widthAnchor.constraint(equalToConstant: 26),
            closeButton.heightAnchor.constraint(equalToConstant: 26),

            scrollView.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 12),
            scrollView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            scrollView.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            scrollView.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -14),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    @objc private func handleClose() {
        onClose?()
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 1, dy: 1)
        let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
        nsColor(hex: 0x0B0F19, alpha: 0.97).setFill()
        path.fill()
        nsColor(hex: 0x22D3EE, alpha: 0.35).setStroke()
        path.lineWidth = 1.2
        path.stroke()
    }
}

@MainActor
final class TendederoClotheslineController {
    private let statusItem: NSStatusItem
    private let statusView = TendederoMenuStatusView()
    private let manager: TendederoManager
    private var panel: NSPanel?
    private let canvas = ClotheslineRopeCanvasView(frame: NSRect(x: 0, y: 0, width: 320, height: 92))
    private var previewPanel: NSPanel?
    private let previewView = TendederoZoomPreviewView(frame: NSRect(x: 0, y: 0, width: 320, height: 220))
    private var previewHideWork: DispatchWorkItem?
    private var fullImageCache: [String: NSImage] = [:]
    private var allModalPanel: NSPanel?
    private let allModalView = TendederoAllModalContainerView(frame: NSRect(x: 0, y: 0, width: 616, height: 420))
    private var modalClickMonitor: Any?
    private var isEnabled = true
    private var isPanelVisible = false
    private var autoHideTimer: Timer?

    init(manager: TendederoManager) {
        self.manager = manager
        statusItem = NSStatusBar.system.statusItem(withLength: 42)
        statusItem.button?.addSubview(statusView)
        statusItem.button?.frame = statusView.bounds
        statusView.onClick = { [weak self] in
            self?.togglePanel()
        }
        statusView.onHover = { [weak self] in
            self?.showPanel()
        }
        allModalView.onClose = { [weak self] in
            self?.closeAllModal()
        }
    }

    func setEnabled(_ enabled: Bool) {
        isEnabled = enabled
        statusItem.isVisible = enabled
        if !enabled {
            hidePanel()
            closeAllModal()
        }
    }

    func update(items: [TendederoItem], hasNew: Bool) {
        statusView.update(count: items.count, isOpen: isPanelVisible)
        rebuildCards(items: items)
        if allModalPanel?.isVisible == true {
            if items.isEmpty {
                closeAllModal()
            } else {
                rebuildAllModalGrid(items: items)
            }
        }
        if hasNew && isEnabled && !items.isEmpty {
            showPanel()
        } else if items.isEmpty && isPanelVisible {
            hidePanel()
        } else if isPanelVisible {
            positionPanel(itemCount: visibleCount(for: items))
        }
    }

    func togglePanel() {
        guard isEnabled else { return }
        if isPanelVisible {
            hidePanel()
        } else {
            showPanel()
        }
    }

    func showPanel() {
        guard isEnabled, !manager.items.isEmpty else { return }
        if panel == nil {
            let p = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 320, height: 92),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            p.level = .statusBar
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = false
            p.contentView = canvas
            panel = p
        }
        positionPanel(itemCount: visibleCount(for: manager.items))
        panel?.orderFrontRegardless()
        isPanelVisible = true
        statusView.update(count: manager.items.count, isOpen: true)
        scheduleAutoHide()
    }

    func hidePanel() {
        autoHideTimer?.invalidate()
        autoHideTimer = nil
        hideZoomPreviewImmediately()
        panel?.orderOut(nil)
        isPanelVisible = false
        statusView.update(count: manager.items.count, isOpen: false)
    }

    private func openAllModal() {
        guard !manager.items.isEmpty else { return }
        hideZoomPreviewImmediately()
        if allModalPanel == nil {
            let p = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 616, height: 420),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            p.level = .statusBar
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = true
            p.contentView = allModalView
            allModalPanel = p
        }
        rebuildAllModalGrid(items: manager.items)
        if let screen = NSScreen.main ?? NSScreen.screens.first, let modal = allModalPanel {
            let vis = screen.visibleFrame
            let w: CGFloat = 616
            let h: CGFloat = 420
            let x = vis.midX - w / 2
            let y = vis.midY - h / 2
            modal.setFrame(NSRect(x: x, y: y, width: w, height: h), display: true)
            modal.orderFrontRegardless()
        }
        installModalOutsideMonitor()
    }

    private func closeAllModal() {
        hideZoomPreviewImmediately()
        allModalPanel?.orderOut(nil)
        if let monitor = modalClickMonitor {
            NSEvent.removeMonitor(monitor)
            modalClickMonitor = nil
        }
        if isPanelVisible {
            scheduleAutoHide()
        }
    }

    private func installModalOutsideMonitor() {
        if let monitor = modalClickMonitor {
            NSEvent.removeMonitor(monitor)
            modalClickMonitor = nil
        }
        modalClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, let modal = self.allModalPanel, modal.isVisible else { return }
                let loc = NSEvent.mouseLocation
                if !modal.frame.contains(loc) {
                    self.closeAllModal()
                }
            }
        }
    }

    private func rebuildAllModalGrid(items: [TendederoItem]) {
        allModalView.titleLabel.stringValue = "Capturas en Tendedero (\(items.count))"
        let grid = allModalView.gridContainer
        for sub in grid.subviews {
            sub.removeFromSuperview()
        }

        let cols = 5
        let cardW: CGFloat = 108
        let cardH: CGFloat = 86
        let gap: CGFloat = 10
        let rows = max(1, Int(ceil(Double(items.count) / Double(cols))))
        let totalW = CGFloat(cols) * cardW + CGFloat(cols - 1) * gap
        let totalH = max(340, CGFloat(rows) * cardH + CGFloat(rows - 1) * gap + 8)
        grid.frame = NSRect(x: 0, y: 0, width: totalW, height: totalH)

        for (idx, item) in items.enumerated() {
            let row = idx / cols
            let col = idx % cols
            let x = CGFloat(col) * (cardW + gap)
            let y = totalH - CGFloat(row + 1) * cardH - CGFloat(row) * gap
            let card = ClotheslineCardView(
                item: item,
                cardSize: NSSize(width: cardW, height: cardH),
                onCopy: { [weak self] it in self?.manager.copyToClipboard(it) },
                onDelete: { [weak self] it in self?.manager.deleteItem(it) },
                onHoverChanged: { [weak self] it, view, hovered in
                    self?.handleCardHover(item: it, cardView: view, hovered: hovered)
                }
            )
            card.translatesAutoresizingMaskIntoConstraints = true
            card.frame = NSRect(x: x, y: y, width: cardW, height: cardH)
            grid.addSubview(card)
        }
    }

    private func handleCardHover(item: TendederoItem, cardView: NSView, hovered: Bool) {
        if !hovered {
            previewHideWork?.cancel()
            let work = DispatchWorkItem { [weak self] in
                self?.previewPanel?.orderOut(nil)
            }
            previewHideWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08, execute: work)
            return
        }

        previewHideWork?.cancel()
        previewHideWork = nil

        let fullImg = resolvePreviewImage(for: item)
        previewView.update(image: fullImg, text: item.text)

        if previewPanel == nil {
            let p = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 420, height: 280),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            p.level = NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue + 1)
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = true
            p.ignoresMouseEvents = true
            p.contentView = previewView
            previewPanel = p
        }

        guard let win = cardView.window,
              let screen = win.screen ?? NSScreen.main ?? NSScreen.screens.first,
              let previewPanel else { return }

        let targetSize: NSSize
        if let text = item.text, !text.isEmpty {
            targetSize = NSSize(width: 420, height: 240)
        } else {
            let imgSize = fullImg.size
            let maxW: CGFloat = 480
            let maxH: CGFloat = 340
            let aspect = imgSize.height > 0 ? (imgSize.width / imgSize.height) : 1.5
            var w = maxW
            var h = w / max(0.3, aspect)
            if h > maxH {
                h = maxH
                w = h * aspect
            }
            targetSize = NSSize(width: max(220, w), height: max(150, h))
        }

        let rectInWin = cardView.convert(cardView.bounds, to: nil)
        let cardScreenRect = win.convertToScreen(rectInWin)
        let vis = screen.visibleFrame

        var x = cardScreenRect.midX - targetSize.width / 2
        x = max(vis.minX + 8, min(vis.maxX - targetSize.width - 8, x))

        var y = cardScreenRect.minY - targetSize.height - 8
        if y < vis.minY + 8 {
            y = min(vis.maxY - targetSize.height - 8, cardScreenRect.maxY + 8)
        }

        previewPanel.setFrame(NSRect(x: x, y: y, width: targetSize.width, height: targetSize.height), display: true)
        previewPanel.orderFrontRegardless()
    }

    private func hideZoomPreviewImmediately() {
        previewHideWork?.cancel()
        previewHideWork = nil
        previewPanel?.orderOut(nil)
    }

    private func resolvePreviewImage(for item: TendederoItem) -> NSImage {
        if let cached = fullImageCache[item.id] {
            return cached
        }
        if let url = item.url, let loaded = NSImage(contentsOf: url) {
            if fullImageCache.count > 24 {
                fullImageCache.removeAll()
            }
            fullImageCache[item.id] = loaded
            return loaded
        }
        return item.thumbnail
    }

    private func visibleCount(for items: [TendederoItem]) -> Int {
        return min(5, items.count)
    }

    private func scheduleAutoHide() {
        autoHideTimer?.invalidate()
        autoHideTimer = Timer.scheduledTimer(withTimeInterval: 4.0, repeats: false) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if self.allModalPanel?.isVisible == true || self.previewPanel?.isVisible == true {
                    self.scheduleAutoHide()
                    return
                }
                if let frame = self.panel?.frame, frame.contains(NSEvent.mouseLocation) {
                    self.scheduleAutoHide()
                    return
                }
                self.hidePanel()
            }
        }
    }

    private func positionPanel(itemCount: Int) {
        guard let panel, let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        let count = max(1, min(5, itemCount))
        let width = CGFloat(count * 98 + 32)
        let height: CGFloat = 92
        let visible = screen.visibleFrame
        let x = visible.midX - (width / 2)
        let y = visible.maxY - height - 2
        panel.setFrame(NSRect(x: x, y: y, width: width, height: height), display: true)
    }

    private func rebuildCards(items: [TendederoItem]) {
        for v in canvas.cardsStack.arrangedSubviews {
            canvas.cardsStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        if items.count > 5 {
            for item in items.prefix(4) {
                let card = ClotheslineCardView(
                    item: item,
                    onCopy: { [weak self] it in self?.manager.copyToClipboard(it) },
                    onDelete: { [weak self] it in self?.manager.deleteItem(it) },
                    onHoverChanged: { [weak self] it, view, hovered in
                        self?.handleCardHover(item: it, cardView: view, hovered: hovered)
                    }
                )
                canvas.cardsStack.addArrangedSubview(card)
            }
            let overflow = ClotheslineOverflowCardView(
                totalCount: items.count,
                preview: items[4].thumbnail,
                onClick: { [weak self] in self?.openAllModal() }
            )
            canvas.cardsStack.addArrangedSubview(overflow)
        } else {
            for item in items.prefix(5) {
                let card = ClotheslineCardView(
                    item: item,
                    onCopy: { [weak self] it in self?.manager.copyToClipboard(it) },
                    onDelete: { [weak self] it in self?.manager.deleteItem(it) },
                    onHoverChanged: { [weak self] it, view, hovered in
                        self?.handleCardHover(item: it, cardView: view, hovered: hovered)
                    }
                )
                canvas.cardsStack.addArrangedSubview(card)
            }
        }
    }

    func teardown() {
        hidePanel()
        closeAllModal()
        NSStatusBar.system.removeStatusItem(statusItem)
    }
}

@MainActor
final class NovaTouchBarController: NSObject, NSTouchBarDelegate {
    private enum TouchBarMode {
        case dock
        case spotify
        case volumePrecision
        case tendedero
    }

    private let trayId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.tray")
    private let dockId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.dock")
    private let tendederoBtnId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.tendedero.btn")
    private let monitorsId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.monitors")
    private let tendederoBackId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.tendedero.back")
    private let tendederoStripId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.tendedero.strip")
    private let tendederoClearId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.tendedero.clear")
    private let spotifyBackId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.back")
    private let spotifyTrackId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.track")
    private let spotifyEqId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.eq")
    private let spotifyControlsId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.controls")
    private let spotifyScrubberId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.scrubber")
    private let spotifyVolumeId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.volume")
    private let spotifyEqAppId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.eqapp")
    private let spotifyLaunchId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.spotify.launch")
    private let volumeBackId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.volume.back")
    private let volumeExpandedId = NSTouchBarItem.Identifier("com.nova.mousefix.touchbar.volume.expanded")

    private var touchBar: NSTouchBar?
    private var trayItem: NSCustomTouchBarItem?
    private var isEnabled = false
    private var showBattery = true
    private var showClock = true
    private var currentMode: TouchBarMode = .dock
    private var dockPlistModDate: Date?
    private var cachedPinned: [(name: String, url: URL, bundleId: String?, icon: NSImage)] = []

    private let dockStack = NSStackView()
    private let dockScrollView = NSScrollView()
    private var netPill: TouchBarNetPillView!
    private var cpuPill: TouchBarStatPillView!
    private var ramPill: TouchBarStatPillView!
    private var batteryPill: TouchBarBatteryPillView!
    private var clockPill: TouchBarClockPillView!

    private let spotifyService = SpotifyService()
    private var spotifyBackView: TouchBarSpotifyBackView!
    private var spotifyTrackView: TouchBarSpotifyTrackView!
    private var spotifyEqView: TouchBarSpotifyEqualizerView!
    private var spotifyPrevBtn: TouchBarSpotifyIconButton!
    private var spotifyPlayBtn: TouchBarSpotifyIconButton!
    private var spotifyNextBtn: TouchBarSpotifyIconButton!
    private var spotifyScrubberView: TouchBarSpotifyScrubberView!
    private var spotifyVolumeView: TouchBarSpotifyVolumeView!
    private var spotifyEqAppBtn: TouchBarEqMacButtonView!
    private var spotifyLaunchView: TouchBarSpotifyLaunchView!
    private var volumeBackView: TouchBarSpotifyBackView!
    private var volumeExpandedView: TouchBarSpotifyVolumeView!

    private let tendederoManager: TendederoManager
    private var tendederoBtn: TouchBarTendederoButtonView!
    private var tendederoBackView: TouchBarSpotifyBackView!
    private let tendederoStack = NSStackView()
    private let tendederoScrollView = NSScrollView()
    private var tendederoClearBtn: TouchBarTendederoClearButtonView!

    private let onOpenPopover: (String) -> Void

    init(tendederoManager: TendederoManager, onOpenPopover: @escaping (String) -> Void) {
        self.tendederoManager = tendederoManager
        self.onOpenPopover = onOpenPopover
        super.init()
        netPill = TouchBarNetPillView(
            onTap: { [weak self] in self?.minimizeToSystemControls() },
            onLongPress: { [weak self] in self?.onOpenPopover("net") }
        )
        cpuPill = TouchBarStatPillView(
            title: "CPU",
            colorFn: cpuDynamicColor,
            onTap: { [weak self] in self?.minimizeToSystemControls() },
            onLongPress: { [weak self] in self?.onOpenPopover("cpu") }
        )
        ramPill = TouchBarStatPillView(
            title: "RAM",
            colorFn: ramDynamicColor,
            onTap: { [weak self] in self?.minimizeToSystemControls() },
            onLongPress: { [weak self] in self?.onOpenPopover("ram") }
        )
        batteryPill = TouchBarBatteryPillView(
            onTap: { [weak self] in self?.minimizeToSystemControls() },
            onLongPress: { [weak self] in self?.onOpenPopover("battery") }
        )
        clockPill = TouchBarClockPillView(
            onTap: { [weak self] in self?.onOpenPopover("clock") }
        )

        spotifyBackView = TouchBarSpotifyBackView { [weak self] in self?.showDockMode() }
        spotifyTrackView = TouchBarSpotifyTrackView { [weak self] in self?.spotifyService.openSpotify() }
        spotifyEqView = TouchBarSpotifyEqualizerView()
        spotifyPrevBtn = TouchBarSpotifyIconButton(kind: .prev) { [weak self] in self?.spotifyService.previousTrack() }
        spotifyPlayBtn = TouchBarSpotifyIconButton(kind: .playPause) { [weak self] in self?.spotifyService.playPause() }
        spotifyNextBtn = TouchBarSpotifyIconButton(kind: .next) { [weak self] in self?.spotifyService.nextTrack() }
        spotifyScrubberView = TouchBarSpotifyScrubberView { [weak self] sec in self?.spotifyService.seek(toSeconds: sec) }
        spotifyVolumeView = TouchBarSpotifyVolumeView(isExpanded: false) { [weak self] in self?.showVolumePrecisionMode() }
        spotifyEqAppBtn = TouchBarEqMacButtonView { [weak self] in self?.openEqMac() }
        spotifyLaunchView = TouchBarSpotifyLaunchView { [weak self] in self?.spotifyService.openSpotify() }
        volumeBackView = TouchBarSpotifyBackView { [weak self] in self?.showSpotifyMode() }
        volumeExpandedView = TouchBarSpotifyVolumeView(isExpanded: true)

        tendederoBtn = TouchBarTendederoButtonView(
            onTap: { [weak self] in self?.showTendederoMode() },
            onLongPress: { [weak self] in self?.triggerInteractiveClipboardCapture() }
        )
        tendederoBackView = TouchBarSpotifyBackView { [weak self] in self?.showDockMode() }
        tendederoClearBtn = TouchBarTendederoClearButtonView { [weak self] in self?.tendederoManager.clearAll() }

        setupTendederoViews()

        spotifyService.onUpdate = { [weak self] state, artwork in
            guard let self else { return }
            self.spotifyTrackView.update(state: state, artwork: artwork)
            self.spotifyPlayBtn.setPlaying(state.isPlaying)
            self.spotifyEqView.setActive(self.currentMode == .spotify && state.isRunning, isPlaying: state.isPlaying)
            self.spotifyScrubberView.update(position: state.positionSec, duration: state.durationSec)
            if self.currentMode == .spotify {
                let desired: [NSTouchBarItem.Identifier] = state.isRunning
                    ? [self.spotifyBackId, self.spotifyTrackId, self.spotifyEqId, self.spotifyControlsId, self.spotifyScrubberId, self.spotifyVolumeId, self.spotifyEqAppId]
                    : [self.spotifyBackId, self.spotifyLaunchId, self.spotifyVolumeId, self.spotifyEqAppId]
                if self.touchBar?.defaultItemIdentifiers != desired {
                    self.touchBar?.defaultItemIdentifiers = desired
                }
            }
        }

        setupDockViews()
        setupWorkspaceObservers()
    }

    private func setupDockViews() {
        dockStack.orientation = .horizontal
        dockStack.spacing = 4
        dockStack.edgeInsets = NSEdgeInsets(top: 0, left: 4, bottom: 0, right: 6)
        dockStack.translatesAutoresizingMaskIntoConstraints = false

        dockScrollView.drawsBackground = false
        dockScrollView.hasHorizontalScroller = false
        dockScrollView.hasVerticalScroller = false
        dockScrollView.allowedTouchTypes = [.direct]
        dockScrollView.documentView = dockStack
        dockScrollView.translatesAutoresizingMaskIntoConstraints = false

        NSLayoutConstraint.activate([
            dockScrollView.heightAnchor.constraint(equalToConstant: 30),
            dockStack.heightAnchor.constraint(equalToConstant: 30),
            dockStack.topAnchor.constraint(equalTo: dockScrollView.contentView.topAnchor),
            dockStack.bottomAnchor.constraint(equalTo: dockScrollView.contentView.bottomAnchor),
            dockStack.leadingAnchor.constraint(equalTo: dockScrollView.contentView.leadingAnchor),
        ])
    }

    private func setupTendederoViews() {
        tendederoStack.orientation = .horizontal
        tendederoStack.spacing = 6
        tendederoStack.edgeInsets = NSEdgeInsets(top: 1, left: 4, bottom: 1, right: 6)
        tendederoStack.translatesAutoresizingMaskIntoConstraints = false

        tendederoScrollView.drawsBackground = false
        tendederoScrollView.hasHorizontalScroller = false
        tendederoScrollView.hasVerticalScroller = false
        tendederoScrollView.allowedTouchTypes = [.direct]
        tendederoScrollView.documentView = tendederoStack
        tendederoScrollView.translatesAutoresizingMaskIntoConstraints = false

        NSLayoutConstraint.activate([
            tendederoScrollView.heightAnchor.constraint(equalToConstant: 30),
            tendederoStack.heightAnchor.constraint(equalToConstant: 30),
            tendederoStack.topAnchor.constraint(equalTo: tendederoScrollView.contentView.topAnchor),
            tendederoStack.bottomAnchor.constraint(equalTo: tendederoScrollView.contentView.bottomAnchor),
            tendederoStack.leadingAnchor.constraint(equalTo: tendederoScrollView.contentView.leadingAnchor),
        ])
    }

    func updateTendedero(items: [TendederoItem]) {
        tendederoBtn.update(count: items.count)
        for v in tendederoStack.arrangedSubviews {
            tendederoStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        if items.isEmpty {
            let emptyLabel = NSTextField(labelWithString: "Sin capturas recientes")
            emptyLabel.font = NSFont.systemFont(ofSize: 11, weight: .medium)
            emptyLabel.textColor = NSColor.white.withAlphaComponent(0.55)
            tendederoStack.addArrangedSubview(emptyLabel)
        } else {
            for item in items {
                let thumb = TouchBarTendederoThumbView(
                    item: item,
                    onTapCopy: { [weak self] it in self?.tendederoManager.copyToClipboard(it) },
                    onLongPressDelete: { [weak self] it in self?.tendederoManager.deleteItem(it) }
                )
                tendederoStack.addArrangedSubview(thumb)
            }
        }
    }

    private func setupWorkspaceObservers() {
        let nc = NSWorkspace.shared.notificationCenter
        let names: [NSNotification.Name] = [
            NSWorkspace.didLaunchApplicationNotification,
            NSWorkspace.didTerminateApplicationNotification,
            NSWorkspace.didActivateApplicationNotification,
            NSWorkspace.didHideApplicationNotification,
            NSWorkspace.didUnhideApplicationNotification,
        ]
        for name in names {
            nc.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    self?.reloadDockItems()
                }
            }
        }

        nc.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.isEnabled else { return }
                self.present()
            }
        }
    }

    func setEnabled(_ enabled: Bool) {
        isEnabled = enabled
        if enabled {
            registerTrayIfNeeded()
            reloadDockItems()
            present()
        } else {
            dismiss()
        }
    }

    func setBatteryVisible(_ visible: Bool) {
        showBattery = visible
        batteryPill.isHidden = !visible
    }

    func setClockVisible(_ visible: Bool) {
        showClock = visible
        clockPill.isHidden = !visible
    }

    func updateClockStyle(_ styleId: String, accentHex: String) {
        clockPill.updateStyle(styleId, accentHex: accentHex)
    }

    func updateWeather(emoji: String, temp: Int?) {
        clockPill.updateWeather(emoji: emoji, temp: temp)
    }

    private func registerTrayIfNeeded() {
        if trayItem == nil {
            let item = NSCustomTouchBarItem(identifier: trayId)
            let btn = NSButton(title: "", target: self, action: #selector(trayTapped))
            if let img = NSImage(systemSymbolName: "square.grid.2x2.fill", accessibilityDescription: "MOUSE FIX") {
                btn.image = img
                btn.contentTintColor = nsColor(hex: 0x38BDF8)
            } else {
                btn.title = "MF"
            }
            btn.bezelColor = nsColor(hex: 0x161B2A)
            item.view = btn
            trayItem = item
            NSTouchBarItem.addSystemTrayItem(item)
        }
        DFRElementSetControlStripPresenceForIdentifier(trayId, true)
    }

    @objc private func trayTapped() {
        present()
    }

    func showSpotifyMode() {
        currentMode = .spotify
        let spotifyRunningNow = !NSRunningApplication.runningApplications(withBundleIdentifier: "com.spotify.client").isEmpty
        let desired: [NSTouchBarItem.Identifier] = spotifyRunningNow
            ? [spotifyBackId, spotifyTrackId, spotifyEqId, spotifyControlsId, spotifyScrubberId, spotifyVolumeId, spotifyEqAppId]
            : [spotifyBackId, spotifyLaunchId, spotifyVolumeId, spotifyEqAppId]
        touchBar?.defaultItemIdentifiers = desired
        spotifyVolumeView.refresh()
        spotifyService.startObserving()
    }

    func showVolumePrecisionMode() {
        currentMode = .volumePrecision
        let (vol, muted) = spotifyVolumeView.currentVolumeState
        volumeExpandedView.syncState(volume: vol, isMuted: muted)
        volumeExpandedView.refresh()
        touchBar?.defaultItemIdentifiers = [volumeBackId, volumeExpandedId]
    }

    private func openEqMac() {
        let eqURL = URL(fileURLWithPath: "/Applications/eqMac.app")
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true
        NSWorkspace.shared.openApplication(at: eqURL, configuration: config, completionHandler: nil)
    }

    func showDockMode() {
        currentMode = .dock
        spotifyEqView.stopAnimation()
        spotifyService.stopObserving()
        touchBar?.defaultItemIdentifiers = [dockId, tendederoBtnId, monitorsId]
        reloadDockItems()
    }

    func showTendederoMode() {
        currentMode = .tendedero
        spotifyEqView.stopAnimation()
        spotifyService.stopObserving()
        updateTendedero(items: tendederoManager.items)
        touchBar?.defaultItemIdentifiers = [tendederoBackId, tendederoStripId, tendederoClearId]
    }

    func triggerInteractiveClipboardCapture() {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let dir = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Application Support/Tendedero/Screenshots")
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd_HH-mm-ss-SSS"
            let filePath = (dir as NSString).appendingPathComponent("Captura_\(formatter.string(from: Date())).png")

            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            process.arguments = ["-i", filePath]
            do {
                try process.run()
                process.waitUntilExit()
            } catch {
                return
            }

            guard FileManager.default.fileExists(atPath: filePath),
                  let image = NSImage(contentsOfFile: filePath)
            else { return }

            DispatchQueue.main.async {
                let pb = NSPasteboard.general
                pb.clearContents()
                pb.writeObjects([image])
                self?.tendederoManager.markPasteboardHandled()
                self?.tendederoManager.reloadNow()
            }
        }
    }

    func present() {
        guard isEnabled else { return }
        registerTrayIfNeeded()

        if touchBar == nil {
            let bar = NSTouchBar()
            bar.delegate = self
            bar.defaultItemIdentifiers = [dockId, tendederoBtnId, monitorsId]
            touchBar = bar
        }

        if let bar = touchBar {
            DFRSystemModalShowsCloseBoxWhenFrontMost(false)
            NSTouchBar.presentSystemModalTouchBar(bar, placement: 1, systemTrayItemIdentifier: trayId)
        }
    }

    func minimizeToSystemControls() {
        guard isEnabled, let bar = touchBar else { return }
        registerTrayIfNeeded()
        NSTouchBar.minimizeSystemModalTouchBar(bar)
    }

    func dismiss() {
        spotifyService.stopObserving()
        if let bar = touchBar {
            NSTouchBar.dismissSystemModalTouchBar(bar)
        }
        DFRElementSetControlStripPresenceForIdentifier(trayId, false)
    }

    func teardown() {
        dismiss()
        if let item = trayItem {
            NSTouchBarItem.removeSystemTrayItem(item)
            trayItem = nil
        }
    }

    func update(metrics: SystemMetrics) {
        netPill.update(down: metrics.downBps, up: metrics.upBps)
        cpuPill.update(pct: metrics.cpuPct)
        ramPill.update(pct: metrics.ramPct)
        batteryPill.update(metrics: metrics)
    }

    func touchBar(_ touchBar: NSTouchBar, makeItemForIdentifier identifier: NSTouchBarItem.Identifier) -> NSTouchBarItem? {
        if identifier == dockId {
            let item = NSCustomTouchBarItem(identifier: dockId)
            item.view = dockScrollView
            return item
        }
        if identifier == tendederoBtnId {
            let item = NSCustomTouchBarItem(identifier: tendederoBtnId)
            item.view = tendederoBtn
            return item
        }
        if identifier == tendederoBackId {
            let item = NSCustomTouchBarItem(identifier: tendederoBackId)
            item.view = tendederoBackView
            return item
        }
        if identifier == tendederoStripId {
            let item = NSCustomTouchBarItem(identifier: tendederoStripId)
            item.view = tendederoScrollView
            return item
        }
        if identifier == tendederoClearId {
            let item = NSCustomTouchBarItem(identifier: tendederoClearId)
            item.view = tendederoClearBtn
            return item
        }
        if identifier == monitorsId {
            let item = NSCustomTouchBarItem(identifier: monitorsId)
            batteryPill.isHidden = !showBattery
            clockPill.isHidden = !showClock
            let stack = NSStackView(views: [netPill, cpuPill, ramPill, batteryPill, clockPill])
            stack.orientation = .horizontal
            stack.spacing = 4
            stack.edgeInsets = NSEdgeInsets(top: 1, left: 4, bottom: 1, right: 4)
            stack.translatesAutoresizingMaskIntoConstraints = false
            item.view = stack
            return item
        }
        if identifier == spotifyBackId {
            let item = NSCustomTouchBarItem(identifier: spotifyBackId)
            item.view = spotifyBackView
            return item
        }
        if identifier == spotifyTrackId {
            let item = NSCustomTouchBarItem(identifier: spotifyTrackId)
            item.view = spotifyTrackView
            return item
        }
        if identifier == spotifyEqId {
            let item = NSCustomTouchBarItem(identifier: spotifyEqId)
            item.view = spotifyEqView
            return item
        }
        if identifier == spotifyControlsId {
            let item = NSCustomTouchBarItem(identifier: spotifyControlsId)
            let stack = NSStackView(views: [spotifyPrevBtn, spotifyPlayBtn, spotifyNextBtn])
            stack.orientation = .horizontal
            stack.spacing = 4
            stack.edgeInsets = NSEdgeInsets(top: 1, left: 2, bottom: 1, right: 2)
            stack.translatesAutoresizingMaskIntoConstraints = false
            item.view = stack
            return item
        }
        if identifier == spotifyScrubberId {
            let item = NSCustomTouchBarItem(identifier: spotifyScrubberId)
            item.view = spotifyScrubberView
            return item
        }
        if identifier == spotifyVolumeId {
            let item = NSCustomTouchBarItem(identifier: spotifyVolumeId)
            item.view = spotifyVolumeView
            return item
        }
        if identifier == spotifyEqAppId {
            let item = NSCustomTouchBarItem(identifier: spotifyEqAppId)
            item.view = spotifyEqAppBtn
            return item
        }
        if identifier == volumeBackId {
            let item = NSCustomTouchBarItem(identifier: volumeBackId)
            item.view = volumeBackView
            return item
        }
        if identifier == volumeExpandedId {
            let item = NSCustomTouchBarItem(identifier: volumeExpandedId)
            item.view = volumeExpandedView
            return item
        }
        if identifier == spotifyLaunchId {
            let item = NSCustomTouchBarItem(identifier: spotifyLaunchId)
            item.view = spotifyLaunchView
            return item
        }
        return nil
    }

    private func loadPinnedAppsIfChanged() {
        let plistPath = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Preferences/com.apple.dock.plist")
        let attrs = try? FileManager.default.attributesOfItem(atPath: plistPath)
        let modDate = attrs?[.modificationDate] as? Date

        if let modDate, modDate == dockPlistModDate, !cachedPinned.isEmpty {
            return
        }
        dockPlistModDate = modDate

        guard let data = FileManager.default.contents(atPath: plistPath),
              let plist = try? PropertyListSerialization.propertyList(from: data, options: [], format: nil) as? [String: Any],
              let persistentApps = plist["persistent-apps"] as? [[String: Any]]
        else {
            return
        }

        var items: [(name: String, url: URL, bundleId: String?, icon: NSImage)] = []
        for entry in persistentApps {
            guard let tileData = entry["tile-data"] as? [String: Any],
                  let fileData = tileData["file-data"] as? [String: Any],
                  let urlStr = fileData["_CFURLString"] as? String,
                  let url = URL(string: urlStr)
            else { continue }

            let appPath = url.path
            guard FileManager.default.fileExists(atPath: appPath) else { continue }
            let name = (tileData["file-label"] as? String) ?? url.deletingPathExtension().lastPathComponent
            let bundleId = Bundle(url: url)?.bundleIdentifier
            let icon = NSWorkspace.shared.icon(forFile: appPath)
            icon.size = NSSize(width: 22, height: 22)
            items.append((name: name, url: url, bundleId: bundleId, icon: icon))
        }
        cachedPinned = items
    }

    func reloadDockItems() {
        loadPinnedAppsIfChanged()

        let runningApps = NSWorkspace.shared.runningApplications.filter {
            $0.activationPolicy == .regular
        }
        let frontmost = NSWorkspace.shared.frontmostApplication

        var matchedRunningPIDs = Set<pid_t>()
        var entries: [DockAppEntry] = []

        for pinned in cachedPinned {
            let pinnedPath = pinned.url.standardizedFileURL.path
            let matched = runningApps.first { runApp in
                if let bundleId = pinned.bundleId, runApp.bundleIdentifier == bundleId {
                    return true
                }
                if let runPath = runApp.bundleURL?.standardizedFileURL.path, runPath == pinnedPath {
                    return true
                }
                return false
            }
            if let matched {
                matchedRunningPIDs.insert(matched.processIdentifier)
            }
            let isActive = matched != nil && matched?.processIdentifier == frontmost?.processIdentifier
            entries.append(DockAppEntry(
                name: pinned.name,
                bundleURL: pinned.url,
                bundleId: pinned.bundleId,
                icon: pinned.icon,
                runningApp: matched,
                isPinned: true,
                isActive: isActive
            ))
        }

        var unpinnedEntries: [DockAppEntry] = []
        for runApp in runningApps where !matchedRunningPIDs.contains(runApp.processIdentifier) {
            let icon = runApp.icon ?? NSImage(size: NSSize(width: 22, height: 22))
            icon.size = NSSize(width: 22, height: 22)
            let isActive = runApp.processIdentifier == frontmost?.processIdentifier
            unpinnedEntries.append(DockAppEntry(
                name: runApp.localizedName ?? "App",
                bundleURL: runApp.bundleURL,
                bundleId: runApp.bundleIdentifier,
                icon: icon,
                runningApp: runApp,
                isPinned: false,
                isActive: isActive
            ))
        }

        for view in dockStack.arrangedSubviews {
            dockStack.removeArrangedSubview(view)
            view.removeFromSuperview()
        }

        for entry in entries {
            dockStack.addArrangedSubview(TouchBarDockItemView(
                entry: entry,
                onTap: activateOrLaunch,
                onLongPress: { [weak self] in self?.showSpotifyMode() }
            ))
        }

        if !unpinnedEntries.isEmpty {
            if !entries.isEmpty {
                dockStack.addArrangedSubview(TouchBarSeparatorView())
            }
            for entry in unpinnedEntries {
                dockStack.addArrangedSubview(TouchBarDockItemView(
                    entry: entry,
                    onTap: activateOrLaunch,
                    onLongPress: { [weak self] in self?.showSpotifyMode() }
                ))
            }
        }
    }

    private func activateOrLaunch(_ entry: DockAppEntry) {
        if let running = entry.runningApp, running.isHidden {
            running.unhide()
        }
        if let url = entry.bundleURL {
            let config = NSWorkspace.OpenConfiguration()
            config.activates = true
            NSWorkspace.shared.openApplication(at: url, configuration: config, completionHandler: nil)
            return
        }
        if let running = entry.runningApp {
            running.activate(options: [.activateAllWindows])
        }
    }
}

// MARK: - App Coordinator

@MainActor
final class NovaBarDelegate: NSObject, NSApplicationDelegate {
    private var showMenuBar: Bool
    private var enableTouchBar: Bool
    private var enableTouchBarClock: Bool
    private var enableTendedero: Bool
    private var batteryMode: String
    private var clickAnim: String
    private var clockStyle: String
    private var accentColor: String
    private var menuBarController: MenuBarController?
    private var touchBarController: NovaTouchBarController?
    private let tendederoManager = TendederoManager()
    private var clotheslineController: TendederoClotheslineController?
    private let sampler = SystemMetricsSampler()
    private var timer: Timer?

    init(
        showMenuBar: Bool,
        enableTouchBar: Bool,
        enableTouchBarClock: Bool,
        enableTendedero: Bool,
        batteryMode: String,
        clickAnim: String,
        clockStyle: String,
        accentColor: String
    ) {
        self.showMenuBar = showMenuBar
        self.enableTouchBar = enableTouchBar
        self.enableTouchBarClock = enableTouchBarClock
        self.enableTendedero = enableTendedero
        self.batteryMode = batteryMode
        self.clickAnim = clickAnim
        self.clockStyle = clockStyle
        self.accentColor = accentColor
    }

    private var showBatteryInMenuBar: Bool {
        return batteryMode == "menubar" || batteryMode == "both"
    }

    private var showBatteryInTouchBar: Bool {
        return batteryMode == "touchbar" || batteryMode == "both"
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        menuBarController = MenuBarController { tab, rect in
            let primaryHeight = NSScreen.screens.first?.frame.height ?? 900
            let electronX = rect.midX
            let electronY = primaryHeight - rect.minY
            IPCEmitter.shared.send([
                "type": "toggle-popover",
                "tab": tab,
                "source": "menubar",
                "x": electronX,
                "y": electronY,
            ])
        }
        menuBarController?.applyVisibility(showMonitors: showMenuBar, showBattery: showBatteryInMenuBar)

        touchBarController = NovaTouchBarController(tendederoManager: tendederoManager) { tab in
            IPCEmitter.shared.send([
                "type": "toggle-popover",
                "tab": tab,
                "source": "touchbar",
            ])
        }
        TouchBarTappableView.clickAnim = clickAnim
        TouchBarTappableView.accentColorHex = accentColor
        touchBarController?.setBatteryVisible(showBatteryInTouchBar)
        touchBarController?.setClockVisible(enableTouchBarClock)
        touchBarController?.updateClockStyle(clockStyle, accentHex: accentColor)
        touchBarController?.setEnabled(enableTouchBar)

        clotheslineController = TendederoClotheslineController(manager: tendederoManager)
        clotheslineController?.setEnabled(enableTendedero)
        tendederoManager.onChange = { [weak self] items, hasNew in
            self?.touchBarController?.updateTendedero(items: items)
            self?.clotheslineController?.update(items: items, hasNew: hasNew)
        }
        tendederoManager.start()

        startStdinReader()
        startMetricsTimer()
        startWorkspaceObserver()
        emitOpenWindows()

        IPCEmitter.shared.send([
            "type": "ready",
            "hasTouchBar": true,
            "pid": ProcessInfo.processInfo.processIdentifier,
        ])
    }

    func applicationWillTerminate(_ notification: Notification) {
        timer?.invalidate()
        tendederoManager.stop()
        clotheslineController?.teardown()
        touchBarController?.teardown()
        menuBarController?.teardown()
    }

    private func startWorkspaceObserver() {
        let nc = NSWorkspace.shared.notificationCenter
        let names: [Notification.Name] = [
            NSWorkspace.didLaunchApplicationNotification,
            NSWorkspace.didTerminateApplicationNotification,
            NSWorkspace.didActivateApplicationNotification,
            NSWorkspace.didHideApplicationNotification,
            NSWorkspace.didUnhideApplicationNotification,
        ]
        for name in names {
            nc.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    self?.emitOpenWindows()
                }
            }
        }
    }

    private func emitOpenWindows() {
        let apps: [[String: String]] = NSWorkspace.shared.runningApplications.compactMap { app in
            guard app.activationPolicy == .regular else { return nil }
            let name = (app.localizedName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if name.isEmpty || name == "MOUSE FIX" || name == "Electron" { return nil }
            let path = app.bundleURL?.path ?? ""
            return ["name": name, "path": path]
        }
        IPCEmitter.shared.send([
            "type": "open-windows",
            "apps": apps,
        ])
    }

    private func startMetricsTimer() {
        let initial = sampler.sample()
        menuBarController?.update(metrics: initial)
        touchBarController?.update(metrics: initial)
        IPCEmitter.shared.send(initial.toDictionary())

        timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                let m = self.sampler.sample()
                self.menuBarController?.update(metrics: m)
                self.touchBarController?.update(metrics: m)
                IPCEmitter.shared.send(m.toDictionary())
            }
        }
    }

    private func startStdinReader() {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            while let line = readLine(strippingNewline: true) {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { continue }
                guard let data = trimmed.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let cmd = obj["cmd"] as? String
                else { continue }

                Task { @MainActor in
                    self?.handleCommand(cmd, payload: obj)
                }
            }
            Task { @MainActor in
                NSApp.terminate(nil)
            }
        }
    }

    private func handleCommand(_ cmd: String, payload: [String: Any]) {
        switch cmd {
        case "config":
            if let show = payload["showMenuBar"] as? Bool {
                showMenuBar = show
            }
            if let mode = payload["batteryMode"] as? String,
               ["off", "menubar", "touchbar", "both"].contains(mode)
            {
                batteryMode = mode
            }
            menuBarController?.applyVisibility(showMonitors: showMenuBar, showBattery: showBatteryInMenuBar)
            touchBarController?.setBatteryVisible(showBatteryInTouchBar)

            if let touch = payload["enableTouchBar"] as? Bool {
                enableTouchBar = touch
                touchBarController?.setEnabled(touch)
            }
            if let clk = payload["enableTouchBarClock"] as? Bool {
                enableTouchBarClock = clk
                touchBarController?.setClockVisible(clk)
            }
            if let tend = payload["enableTendedero"] as? Bool {
                enableTendedero = tend
                clotheslineController?.setEnabled(tend)
            }
            if let anim = payload["clickAnim"] as? String {
                clickAnim = anim
                TouchBarTappableView.clickAnim = anim
            }
            if let acc = payload["accentColor"] as? String {
                accentColor = acc
                TouchBarTappableView.accentColorHex = acc
            }
            if let clkStyle = payload["clockStyle"] as? String {
                clockStyle = clkStyle
            }
            touchBarController?.updateClockStyle(clockStyle, accentHex: accentColor)
        case "weather":
            let emoji = (payload["emoji"] as? String) ?? ""
            let temp = payload["temp"] as? Int
            touchBarController?.updateWeather(emoji: emoji, temp: temp)
        case "touchbar-present":
            if enableTouchBar {
                touchBarController?.present()
            }
        case "list-windows":
            emitOpenWindows()
        case "quit":
            NSApp.terminate(nil)
        default:
            break
        }
    }
}

// MARK: - Entrypoint

func parseBoolArg(_ prefix: String, defaultValue: Bool) -> Bool {
    for arg in CommandLine.arguments {
        if arg.hasPrefix(prefix) {
            let val = String(arg.dropFirst(prefix.count)).lowercased()
            return val == "true" || val == "1" || val == "yes"
        }
    }
    return defaultValue
}

func parseStringArg(_ prefix: String, defaultValue: String) -> String {
    for arg in CommandLine.arguments {
        if arg.hasPrefix(prefix) {
            return String(arg.dropFirst(prefix.count)).lowercased()
        }
    }
    return defaultValue
}

let showMenuBarArg = parseBoolArg("--menu-bar=", defaultValue: true)
let enableTouchBarArg = parseBoolArg("--touch-bar=", defaultValue: true)
let enableTouchBarClockArg = parseBoolArg("--touch-bar-clock=", defaultValue: true)
let enableTendederoArg = parseBoolArg("--tendedero=", defaultValue: true)
let batteryModeRaw = parseStringArg("--battery-mode=", defaultValue: "both")
let batteryModeArg = ["off", "menubar", "touchbar", "both"].contains(batteryModeRaw) ? batteryModeRaw : "both"
let clickAnimArg = parseStringArg("--click-anim=", defaultValue: "fireworks")
let clockStyleArg = parseStringArg("--clock-style=", defaultValue: "modern-digital")
let accentColorArg = parseStringArg("--accent-color=", defaultValue: "#38bdf8")

let app = MainActor.assumeIsolated {
    let instance = NSApplication.shared
    instance.setActivationPolicy(.accessory)
    let delegate = NovaBarDelegate(
        showMenuBar: showMenuBarArg,
        enableTouchBar: enableTouchBarArg,
        enableTouchBarClock: enableTouchBarClockArg,
        enableTendedero: enableTendederoArg,
        batteryMode: batteryModeArg,
        clickAnim: clickAnimArg,
        clockStyle: clockStyleArg,
        accentColor: accentColorArg
    )
    instance.delegate = delegate
    return instance
}
app.run()

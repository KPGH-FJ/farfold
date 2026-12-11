import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

struct ObservationError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

func copy(_ element: AXUIElement, _ attribute: String) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, attribute as CFString, &result) == .success else { return nil }
    return result
}

func children(_ element: AXUIElement) -> [AXUIElement] {
    copy(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

func text(_ element: AXUIElement, _ attribute: String) -> String? {
    copy(element, attribute) as? String
}

let fields = [kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXIdentifierAttribute, kAXValueAttribute, kAXHelpAttribute]
let identity = [kAXTitleAttribute, kAXDescriptionAttribute, kAXIdentifierAttribute]

func json(_ object: Any) throws {
    let data = try JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([10]))
}

func flatten(_ element: AXUIElement, depth: Int = 0) -> [(AXUIElement, Int)] {
    // Guard against unexpected cycles or large accessible documents.
    guard depth < 50 else { return [] }
    return [(element, depth)] + children(element).prefix(150).flatMap { flatten($0, depth: depth + 1) }
}

func describe(_ root: AXUIElement) -> [[String: Any]] {
    flatten(root).map { element, depth in
        var row: [String: Any] = ["depth": depth]
        for field in fields {
            if let value = text(element, field), !value.isEmpty { row[field] = String(value.prefix(640)) }
        }
        for field in [kAXEnabledAttribute, kAXFocusedAttribute, kAXSelectedAttribute] {
            if let value = copy(element, field) as? Bool { row[field] = value }
        }
        return row
    }
}

func resolve(_ root: AXUIElement, role: String, label: String) throws -> AXUIElement {
    let matched = flatten(root).map(\.0).filter { element in
        text(element, kAXRoleAttribute) == role && (label.isEmpty || identity.contains { text(element, $0) == label })
    }
    guard matched.count == 1, let element = matched.first else {
        throw ObservationError("Expected one \(role) matching the selector. Found \(matched.count).")
    }
    return element
}

func press(_ element: AXUIElement) throws {
    let result = AXUIElementPerformAction(element, kAXPressAction as CFString)
    guard result == .success else { throw ObservationError("AXPress failed with \(result.rawValue).") }
}

func size(_ element: AXUIElement) throws -> CGSize {
    guard let raw = copy(element, kAXSizeAttribute), CFGetTypeID(raw) == AXValueGetTypeID()
    else { throw ObservationError("No candidate window size.") }
    var result = CGSize.zero
    guard AXValueGetValue(raw as! AXValue, .cgSize, &result) else { throw ObservationError("Invalid candidate window size.") }
    return result
}

func activate(_ app: NSRunningApplication) throws {
    if !app.isActive && !app.activate(options: []) { throw ObservationError("Could not activate the candidate.") }
    for _ in 0..<10 {
        if app.isActive { return }
        usleep(50_000)
    }
    throw ObservationError("The candidate did not become the active application.")
}

func key(_ pid: pid_t, code: CGKeyCode, flags: CGEventFlags = [], characters: String? = nil) throws {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
        throw ObservationError("Could not construct key events.")
    }
    down.flags = flags
    up.flags = flags
    if let characters {
        let units = Array(characters.utf16)
        down.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        up.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    }
    down.postToPid(pid)
    up.postToPid(pid)
}

func screenshot(pid: pid_t, title: String, size expectedSize: CGSize, file: String) throws {
    guard CGPreflightScreenCaptureAccess() else { throw ObservationError("Screen capture permission is unavailable.") }
    let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
    let identified = windows.filter { entry in
        guard (entry[kCGWindowOwnerPID as String] as? Int) == Int(pid),
              (entry[kCGWindowLayer as String] as? Int) == 0,
              let bounds = entry[kCGWindowBounds as String] as? [String: Any],
              let width = bounds["Width"] as? Double, let height = bounds["Height"] as? Double,
              abs(width - expectedSize.width) < 2, abs(height - expectedSize.height) < 2
        else { return false }
        return (entry[kCGWindowName as String] as? String).map { $0 == title } ?? true
    }
    guard identified.count == 1, let id = identified.first?[kCGWindowNumber as String] as? Int else {
        throw ObservationError("Could not uniquely identify the native candidate window for capture.")
    }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    process.arguments = ["-x", "-o", "-l", String(id), file]
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 && FileManager.default.fileExists(atPath: file) else {
        throw ObservationError("Native window capture failed.")
    }
    try json(["windowNumber": id, "pid": Int(pid), "title": title])
}

func main(_ args: [String]) throws {
    if args == ["preflight"] {
        try json(["accessibility": AXIsProcessTrusted(), "screenCapture": CGPreflightScreenCaptureAccess(), "display": NSScreen.main != nil])
        return
    }
    guard AXIsProcessTrusted(), args.count >= 3, let pid = pid_t(args[1]), pid > 1,
          let running = NSRunningApplication(processIdentifier: pid) else {
        throw ObservationError("Accessibility permission or the live candidate is unavailable.")
    }
    let command = args[0]
    let title = args[2]
    let application = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(application, 2)
    let windows = copy(application, kAXWindowsAttribute) as? [AXUIElement] ?? []
    let matching = windows.filter { text($0, kAXTitleAttribute) == title }
    guard matching.count == 1, let window = matching.first else {
        throw ObservationError("Expected one Accessibility window with the exact candidate title.")
    }
    switch (command, args.count) {
    case ("tree", 3):
        try json(describe(window))
    case ("press", 5):
        let element = try resolve(window, role: args[3], label: args[4])
        try press(element)
    case ("type", 6):
        guard ["AXTextArea", "AXTextField"].contains(args[3]) else {
            throw ObservationError("Type requires an accessible text area or field.")
        }
        let element = try resolve(window, role: args[3], label: args[4])
        try activate(running)
        guard AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success,
              (copy(element, kAXFocusedAttribute) as? Bool) == true else {
            throw ObservationError("The selected text field did not take focus.")
        }
        guard args[5].count <= 200, args[5].unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else {
            throw ObservationError("Type accepts up to 200 printable characters per command.")
        }
        for character in args[5] {
            try key(pid, code: 0, characters: String(character))
            // WKWebView coalesces input when no time is left for event delivery.
            usleep(35_000)
        }
    case ("capture", 4):
        try activate(running)
        try screenshot(pid: pid, title: title, size: size(window), file: args[3])
    case ("settings", 3), ("quit", 3):
        try activate(running)
        // These AppKit shortcuts route through Farfold's application menu,
        // including the normal asynchronous save-before-quit behavior.
        try key(pid, code: command == "quit" ? 12 : 43, flags: .maskCommand)
    default:
        throw ObservationError("Use tree, press ROLE LABEL, type ROLE LABEL TEXT, capture PNG, settings, or quit.")
    }
}

do { try main(Array(CommandLine.arguments.dropFirst())) }
catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}

import AppKit
import ApplicationServices
import Foundation

// Run after record-installed-case begin. Standard output is the recorder input,
// while standard error carries only scoped readback for independent review.

struct ObservationError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

let clock = ISO8601DateFormatter()
clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

func attribute(_ element: AXUIElement, _ name: String) -> Any? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

struct Control {
    let element: AXUIElement
    let role: String
    let labels: [String]

    init(_ element: AXUIElement) {
        self.element = element
        role = attribute(element, kAXRoleAttribute) as? String ?? ""
        let labelKeys = [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute, kAXValueAttribute]
        labels = labelKeys.compactMap { attribute(element, $0) as? String }
    }

    func matches(_ label: String) -> Bool { labels.contains(label) }
    var enabled: Bool { attribute(element, kAXEnabledAttribute) as? Bool == true }
    var pressable: Bool {
        var actions: CFArray?
        return enabled && AXUIElementCopyActionNames(element, &actions) == .success &&
            (actions as? [String] ?? []).contains(kAXPressAction)
    }
}

struct Desktop {
    let app: NSRunningApplication
    let root: AXUIElement
    let ownerMarker: String

    init(ownerMarker: String, pid: Int32) throws {
        guard AXIsProcessTrusted(), let app = NSRunningApplication(processIdentifier: pid),
              app.bundleIdentifier == "ai.farfold.desktop",
              app.bundleURL?.path == "/Applications/Farfold.app" else {
            throw ObservationError("Expected the installed Farfold process and Accessibility permission.")
        }
        self.app = app
        root = AXUIElementCreateApplication(app.processIdentifier)
        self.ownerMarker = ownerMarker
    }

    func snapshot() -> [Control] {
        var nodes: [Control] = []
        func walk(_ element: AXUIElement, depth: Int) {
            guard depth <= 36, nodes.count < 1_200 else { return }
            nodes.append(Control(element))
            for child in attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
                walk(child, depth: depth + 1)
            }
        }
        for window in attribute(root, kAXWindowsAttribute) as? [AXUIElement] ?? [] {
            walk(window, depth: 0)
        }
        return nodes
    }

    func ownsThread(_ nodes: [Control]) -> Bool {
        let owners = nodes.filter { control in
            control.role == "AXHeading" && control.labels.contains { $0.hasPrefix(ownerMarker) }
        }
        return owners.count == 1 && !nodes.contains { $0.role == "AXButton" && $0.matches("停止") && $0.enabled }
    }

    func panel(_ nodes: [Control]) -> Bool {
        nodes.contains { $0.role == "AXSheet" || ($0.role == "AXWindow" && $0.matches("选择要打开的文件")) }
    }

    func foreground() throws {
        guard !app.isTerminated,
              NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier else {
            throw ObservationError("Farfold lost foreground ownership.")
        }
    }

    func wait(_ reason: String, for condition: () -> Bool) throws {
        let deadline = Date().addingTimeInterval(6)
        repeat {
            try foreground()
            if condition() { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.12))
        } while Date() < deadline
        throw ObservationError(reason)
    }

    func press(_ label: String, in nodes: [Control]) throws {
        try foreground()
        let matches = nodes.filter { $0.matches(label) && $0.pressable }
        guard matches.count == 1, let control = matches.first,
              AXUIElementPerformAction(control.element, kAXPressAction as CFString) == .success else {
            throw ObservationError("Could not press one enabled control: \(label).")
        }
    }

    func key(_ code: CGKeyCode, flags: CGEventFlags = [], text: String? = nil) throws {
        try foreground()
        guard panel(snapshot()), let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
            throw ObservationError("Could not bind input to the Farfold file dialog.")
        }
        down.flags = flags
        up.flags = flags
        if let text {
            let units = Array(text.utf16)
            units.withUnsafeBufferPointer {
                down.keyboardSetUnicodeString(stringLength: $0.count, unicodeString: $0.baseAddress)
            }
        }
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
    }

    func choose(_ file: URL) throws {
        let before = snapshot()
        guard ownsThread(before), !panel(before) else { throw ObservationError("Test dialog or thread ownership changed.") }
        try press("打开文件…", in: before)
        try wait("Farfold file dialog was not observed.") { panel(snapshot()) }
        try key(5, flags: [.maskCommand, .maskShift])
        RunLoop.current.run(until: Date().addingTimeInterval(0.35))
        try key(0, text: file.path)
        RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        try key(36)
        try wait("The file dialog did not select the expected file.") {
            let nodes = snapshot()
            return panel(nodes) && nodes.contains {
                $0.matches(file.lastPathComponent) && attribute($0.element, kAXSelectedAttribute) as? Bool == true
            }
        }
        try key(36)
        try wait("File dialog did not close.") { !panel(snapshot()) }
    }

    func restore() throws {
        let current = snapshot()
        guard ownsThread(current), !panel(current) else { throw ObservationError("Could not restore the owned test pane.") }
        if current.contains(where: { $0.matches("查看对话内容") }) { return }
        if current.contains(where: { $0.role == "AXButton" && $0.matches("返回文件与输出") }) {
            try press("返回文件与输出", in: current)
        }
        // The toolbar and the pane each expose a control with the same label.
        let closers = snapshot().filter { $0.matches("收起对话内容") && $0.pressable }
        if let collapse = closers.last {
            try press("收起对话内容", in: [collapse])
        }
        try wait("The content pane did not return to its closed state.") {
            snapshot().contains { $0.matches("查看对话内容") }
        }
    }
}

func trace(_ action: String, _ values: [String: Any]) throws {
    let entry: [String: Any] = ["action": action, "observedAt": clock.string(from: Date()), "readback": values]
    let data = try JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys, .withoutEscapingSlashes])
    FileHandle.standardError.write(data + Data([10]))
}

func run(_ args: [String]) throws {
    if args.count == 3, args[2] == "--restore", let pid = Int32(args[0]),
       args[1].range(of: "^FF_[A-Z0-9_]+$", options: .regularExpression) != nil {
        let desktop = try Desktop(ownerMarker: args[1], pid: pid)
        guard desktop.ownsThread(desktop.snapshot()) else { throw ObservationError("Owned conversation changed.") }
        desktop.app.activate()
        RunLoop.current.run(until: Date().addingTimeInterval(0.3))
        try desktop.restore()
        return
    }
    guard args.count == 5, let pid = Int32(args[0]),
          args[1].range(of: "^FF_[A-Z0-9_]+$", options: .regularExpression) != nil,
          args[3].range(of: "^[a-z0-9-]+\\.md$", options: .regularExpression) != nil,
          args[4].range(of: "^[a-z0-9-]+\\.md$", options: .regularExpression) != nil,
          args[3] != args[4] else {
        throw ObservationError("Use observe-file-preview.swift <pid from begin> <owned FF_ heading marker> <fixture directory> <valid.md> <invalid.md>.")
    }
    let folder = URL(fileURLWithPath: args[2], isDirectory: true).resolvingSymlinksInPath()
    let good = folder.appendingPathComponent(args[3])
    let bad = folder.appendingPathComponent(args[4])
    for file in [good, bad] {
        let info = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true, let size = info.fileSize,
              (1...4096).contains(size) else { throw ObservationError("Use bounded regular task-owned files.") }
    }
    guard let markdown = String(data: try Data(contentsOf: good), encoding: .utf8),
          let heading = markdown.split(separator: "\n").first, heading.hasPrefix("# FF_"),
          String(data: try Data(contentsOf: bad), encoding: .utf8) == nil else {
        throw ObservationError("Expected marked Markdown and invalid UTF-8 fixtures.")
    }
    let marker = String(heading.dropFirst(2))
    let desktop = try Desktop(ownerMarker: args[1], pid: pid)
    let start = desktop.snapshot()
    guard desktop.ownsThread(start), !desktop.panel(start),
          start.contains(where: { $0.role == "AXButton" && $0.matches("查看对话内容") && $0.enabled }) else {
        throw ObservationError("Expected the owned completed test conversation with its content panel closed.")
    }
    let startedAt = clock.string(from: Date())
    try trace("confirm-owned-thread", ["pid": pid, "headingMarker": args[1], "contentClosed": true])
    desktop.app.activate()
    RunLoop.current.run(until: Date().addingTimeInterval(0.3))
    try desktop.press("查看对话内容", in: desktop.snapshot())
    defer { try? desktop.restore() }
    try desktop.wait("The content panel did not show a local file entry.") {
        desktop.snapshot().contains { $0.role == "AXButton" && $0.matches("打开文件…") && $0.enabled }
    }
    try desktop.choose(good)
    let markdownReadback = desktop.snapshot().compactMap { control in
        [good.lastPathComponent, "排版", "原文", "正在打开文件…", "未能打开文件，请检查位置后重试。"].first(where: control.matches)
            .map { ["label": $0, "role": control.role] }
    }
    try trace("select-markdown-file", ["selectedFile": good.lastPathComponent, "controls": markdownReadback])
    try desktop.wait("The Markdown preview mode controls did not appear.") {
        desktop.snapshot().contains { $0.matches("原文") && $0.pressable }
    }
    let rendered = desktop.snapshot().contains { $0.role == "AXHeading" && $0.matches(marker) }
    try trace("read-rendered-markdown", ["selectedFile": good.lastPathComponent, "headingMarker": marker, "headingVisible": rendered])
    try desktop.press("原文", in: desktop.snapshot())
    try desktop.wait("The Markdown source selection did not settle.") {
        desktop.snapshot().contains { control in control.labels.contains { $0.contains(heading) } }
    }
    try trace("read-markdown-source", ["selectedFile": good.lastPathComponent, "sourceHeading": String(heading)])
    try desktop.choose(bad)
    try desktop.wait("The invalid file did not appear in the preview.") {
        desktop.snapshot().contains { $0.matches(bad.lastPathComponent) }
    }
    let error = "此文件无法作为文字预览，请另存或使用其他应用打开"
    try desktop.wait("The invalid-file readback did not reach a visible outcome.") {
        desktop.snapshot().contains { $0.matches(error) || $0.matches("未能打开文件，请检查位置后重试。") }
    }
    let rejected = desktop.snapshot()
    let specific = rejected.contains { $0.matches(error) }
    let alternatives = ["完整文件另存为…", "用默认应用打开"].filter { name in
        rejected.contains { $0.matches(name) && $0.pressable }
    }
    let stale = rejected.contains { $0.labels.contains { $0.contains(marker) } }
    try trace("read-invalid-utf8", ["selectedFile": bad.lastPathComponent, "specificNoticeVisible": specific, "enabledAlternatives": alternatives, "oldMarkerVisible": stale])
    try desktop.restore()
    try trace("restore-owned-thread", ["contentClosed": true])
    let result: [String: Any] = [
        "startedAt": startedAt,
        "finishedAt": clock.string(from: Date()),
        "observations": ["rendered-markdown": rendered, "markdown-source": true, "invalid-utf8-rejected": specific, "fallback-offered": !alternatives.isEmpty, "stale-preview-hidden": !stale],
    ]
    print(String(decoding: try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]), as: UTF8.self))
}

do {
    try run(Array(CommandLine.arguments.dropFirst()))
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}

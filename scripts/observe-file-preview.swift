import AppKit
import ApplicationServices
import Foundation

// Run after record-installed-case begin. Standard output is the recorder input,
// while standard error carries only scoped readback for independent review.

struct ObservationError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

struct IncompleteCapture: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

let clock: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
}()

func completeTree<Node, Value>(
    from root: Node, maxDepth: Int = 36, maxNodes: Int = 1_200,
    read: (Node) throws -> (Value, [Node])
) throws -> [Value] {
    var values: [Value] = []
    func walk(_ node: Node, depth: Int) throws {
        guard depth <= maxDepth, values.count < maxNodes else {
            throw IncompleteCapture("Preview accessibility traversal reached its limit.")
        }
        let (value, children) = try read(node)
        values.append(value)
        for child in children { try walk(child, depth: depth + 1) }
    }
    try walk(root, depth: 0)
    return values
}

func capturedAttribute(_ status: AXError, value: Any?, name: String) throws -> Any? {
    switch status {
    case .success:
        guard let value else { throw IncompleteCapture("Missing value for \(name).") }
        return value
    case .attributeUnsupported, .noValue:
        return nil
    default:
        throw IncompleteCapture("Accessibility read for \(name) failed (\(status.rawValue)).")
    }
}

func attribute(_ element: AXUIElement, _ name: String) -> Any? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

func readCaptureAttribute(_ element: AXUIElement, _ name: String) throws -> Any? {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return try capturedAttribute(status, value: value, name: name)
}

struct Control {
    static let labelKeys = [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute, kAXValueAttribute]
    // These controls can expose their complete text directly and omit AXChildren.
    static let leafRoles: Set<String> = [
        "AXStaticText", "AXHeading", "AXImage", "AXButton", "AXCheckBox", "AXRadioButton",
        "AXLink", "AXTextArea", "AXTextField", "AXSeparator", "AXDisclosureTriangle",
    ]

    let element: AXUIElement
    let role: String
    let labels: [String]

    init(_ element: AXUIElement) {
        self.element = element
        role = attribute(element, kAXRoleAttribute) as? String ?? ""
        labels = Self.labelKeys.compactMap { attribute(element, $0) as? String }
    }

    init(capturing element: AXUIElement) throws {
        self.element = element
        guard let role = try readCaptureAttribute(element, kAXRoleAttribute) as? String else {
            throw IncompleteCapture("The preview contains a node with no readable accessibility role.")
        }
        self.role = role
        labels = try Self.labelKeys.compactMap { key in
            guard let value = try readCaptureAttribute(element, key) else { return nil }
            if let text = value as? String { return text }
            if let text = value as? NSAttributedString { return text.string }
            if key == kAXValueAttribute && (value is NSNumber || CFGetTypeID(value as CFTypeRef) == AXValueGetTypeID()) {
                return nil
            }
            throw IncompleteCapture("Unexpected accessibility value type for \(key) on \(role).")
        }
    }

    static func captureChildren<Child>(_ value: Any?, role: String) throws -> [Child] {
        if let value {
            guard let children = value as? [Child] else {
                throw IncompleteCapture("Unexpected accessibility children on \(role).")
            }
            return children
        }
        guard leafRoles.contains(role) else {
            throw IncompleteCapture("No accessibility children read for \(role).")
        }
        return []
    }

    func captureChildren() throws -> [AXUIElement] {
        try Self.captureChildren(readCaptureAttribute(element, kAXChildrenAttribute), role: role)
    }

    func matches(_ label: String) -> Bool { labels.contains(label) }
    var enabled: Bool { attribute(element, kAXEnabledAttribute) as? Bool == true }
    var pressable: Bool {
        var actions: CFArray?
        return enabled && AXUIElementCopyActionNames(element, &actions) == .success &&
            (actions as? [String] ?? []).contains(kAXPressAction)
    }

    func capturePressable() throws -> Bool {
        guard let enabled = try readCaptureAttribute(element, kAXEnabledAttribute) as? Bool else {
            throw IncompleteCapture("Accessibility did not report whether a preview action was enabled.")
        }
        if !enabled { return false }
        var actions: CFArray?
        let status = AXUIElementCopyActionNames(element, &actions)
        guard let actionNames = try capturedAttribute(status, value: actions, name: "actions") as? [String] else {
            throw IncompleteCapture("Accessibility did not report the preview control's actions.")
        }
        return actionNames.contains(kAXPressAction)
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
        var queue = (attribute(root, kAXWindowsAttribute) as? [AXUIElement] ?? []).map { ($0, 0) }
        var nodes: [Control] = []
        // This bounded search only locates controls. Absence is proved by a
        // separate complete traversal of the file pane.
        while nodes.count < min(queue.count, 1_200) {
            let (element, depth) = queue[nodes.count]
            nodes.append(Control(element))
            if depth < 36 {
                for child in attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
                    queue.append((child, depth + 1))
                }
            }
        }
        return nodes
    }

    func previewSnapshot(file: String) throws -> [Control] {
        let navigation = snapshot()
        guard ownsThread(navigation), !panel(navigation) else {
            throw IncompleteCapture("Could not confirm the owned conversation and its preview state.")
        }
        let panes = navigation.filter { control in
            control.matches("对话内容面板") && (
                control.role == "AXLandmarkComplementary" ||
                attribute(control.element, kAXSubroleAttribute) as? String == "AXLandmarkComplementary" ||
                (attribute(control.element, "AXDOMClassList") as? [String] ?? []).contains("artifact-pane")
            )
        }
        guard panes.count == 1, let pane = panes.first else {
            throw IncompleteCapture("Could not isolate exactly one file preview pane.")
        }
        let controls = try completeTree(from: pane.element) { element in
            let control = try Control(capturing: element)
            return (control, try control.captureChildren())
        }
        guard controls.contains(where: { $0.role == "AXStaticText" && $0.matches(file) }),
              controls.contains(where: { $0.matches("返回文件与输出") }) else {
            throw IncompleteCapture("The requested file view was not present in the complete preview pane.")
        }
        return controls
    }

    func settledPreview(file: String, reason: String, where ready: ([Control]) throws -> Bool) throws -> [Control] {
        var result: [Control] = []
        var captureError: IncompleteCapture?
        do {
            try wait(reason) {
                let controls: [Control]
                do {
                    controls = try previewSnapshot(file: file)
                    captureError = nil
                } catch let error as IncompleteCapture {
                    captureError = error
                    return false
                }
                guard try ready(controls) else { return false }
                result = controls
                return true
            }
        } catch let error as ObservationError {
            throw captureError ?? IncompleteCapture(error.description)
        }
        return result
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

    func wait(_ reason: String, for condition: () throws -> Bool) throws {
        let deadline = Date().addingTimeInterval(6)
        repeat {
            try foreground()
            if try condition() { return }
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
    let checkedMarkdown = try desktop.settledPreview(
        file: good.lastPathComponent, reason: "The Markdown preview mode controls did not appear."
    ) { controls in
        try controls.filter { $0.matches("原文") }.contains { try $0.capturePressable() }
    }
    let markdownReadback = checkedMarkdown.compactMap { control in
        [good.lastPathComponent, "排版", "原文"].first(where: control.matches)
            .map { ["label": $0, "role": control.role] }
    }
    try trace("select-markdown-file", ["selectedFile": good.lastPathComponent, "controls": markdownReadback, "paneNodesRead": checkedMarkdown.count])
    let rendered = checkedMarkdown.contains { $0.role == "AXHeading" && $0.matches(marker) }
    try trace("read-rendered-markdown", ["selectedFile": good.lastPathComponent, "headingMarker": marker, "headingVisible": rendered])
    try desktop.press("原文", in: checkedMarkdown)
    let checkedSource = try desktop.settledPreview(
        file: good.lastPathComponent, reason: "The Markdown source selection did not settle."
    ) { controls in
        controls.contains { control in control.labels.contains { $0.contains(heading) } }
    }
    try trace("read-markdown-source", ["selectedFile": good.lastPathComponent, "sourceHeading": String(heading), "paneNodesRead": checkedSource.count])
    try desktop.choose(bad)
    let error = "此文件无法作为文字预览，请另存或使用其他应用打开"
    let rejected = try desktop.settledPreview(
        file: bad.lastPathComponent, reason: "The invalid-file readback did not reach a visible outcome."
    ) { controls in
        controls.contains { $0.matches(error) || $0.matches("未能打开文件，请检查位置后重试。") }
    }
    let specific = rejected.contains { $0.matches(error) }
    let alternatives = try ["完整文件另存为…", "用默认应用打开"].filter { name in
        try rejected.filter { $0.role == "AXButton" && $0.matches(name) }.contains { try $0.capturePressable() }
    }
    let stale = rejected.contains { $0.labels.contains { $0.contains(marker) } }
    try trace("read-invalid-utf8", ["selectedFile": bad.lastPathComponent, "specificNoticeVisible": specific, "enabledAlternatives": alternatives, "oldMarkerVisible": stale, "paneNodesRead": rejected.count])
    try desktop.restore()
    try trace("restore-owned-thread", ["contentClosed": true])
    let result: [String: Any] = [
        "startedAt": startedAt,
        "finishedAt": clock.string(from: Date()),
        "observations": ["rendered-markdown": rendered, "markdown-source": true, "invalid-utf8-rejected": specific, "fallback-offered": !alternatives.isEmpty, "stale-preview-hidden": !stale],
    ]
    print(String(decoding: try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]), as: UTF8.self))
}

#if !FARFOLD_CAPTURE_TEST
let command: Void = {
    do {
        try run(Array(CommandLine.arguments.dropFirst()))
    } catch let error as IncompleteCapture {
        try? trace("capture-insufficient", ["reason": error.description])
        exit(2)
    } catch {
        FileHandle.standardError.write(Data("\(error)\n".utf8))
        exit(1)
    }
}()
#endif

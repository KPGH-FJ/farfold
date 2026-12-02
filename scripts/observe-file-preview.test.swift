import ApplicationServices
import Foundation

// Run before taking a real desktop observation. These cases never open Farfold.
@main
struct PreviewCaptureTests {
    static let marker = "old-preview-marker"

    struct Node {
        let labels: [String]
        let children: [Node]
        let childrenStatus: AXError

        init(_ labels: [String] = [], _ children: [Node] = [], childrenStatus: AXError = .success) {
            self.labels = labels
            self.children = children
            self.childrenStatus = childrenStatus
        }
    }

    static func capture(_ root: Node, depth: Int = 36, nodes: Int = 1_200) throws -> [String] {
        let results: [[String]] = try completeTree(from: root, maxDepth: depth, maxNodes: nodes) { node in
            let value = try capturedAttribute(node.childrenStatus, value: node.children, name: kAXChildrenAttribute)
            let children: [Node] = try Control.captureChildren(value, role: "AXGroup")
            return (node.labels, children)
        }
        return results.flatMap { $0 }
    }

    static func requireIncomplete(_ message: String, run: () throws -> Void) throws {
        do {
            try run()
        } catch let error as IncompleteCapture where error.description.contains(message) {
            return
        }
        throw ObservationError("Expected incomplete capture containing: \(message)")
    }

    static func main() throws {
        let stale = Node([marker])
        let present = try capture(Node(["invalid.md", "invalid text"], [stale]))
        let absent = try capture(Node(["invalid.md", "invalid text"], [Node(["save full file"])]))
        precondition(present.contains(marker))
        precondition(!absent.contains(marker))

        // The old walk converted these branches to [], claiming the marker was gone.
        try requireIncomplete(kAXChildrenAttribute) {
            _ = try capture(Node(["invalid text"], [Node([], [stale], childrenStatus: .cannotComplete)]))
        }
        try requireIncomplete("traversal reached its limit") {
            _ = try capture(Node([], [Node([], [stale])]), depth: 1)
        }
        try requireIncomplete("traversal reached its limit") {
            _ = try capture(Node([], [Node(), stale]), nodes: 2)
        }
        let exactlyWithinLimits = try capture(Node([], [stale]), depth: 1, nodes: 2)
        precondition(exactlyWithinLimits.contains(marker))

        for optionalStatus: AXError in [.noValue, .attributeUnsupported] {
            let optionalLabel = try capturedAttribute(optionalStatus, value: nil, name: kAXHelpAttribute)
            precondition(optionalLabel == nil)
            let leafChildren: [Node] = try Control.captureChildren(optionalLabel, role: "AXStaticText")
            precondition(leafChildren.isEmpty)
            try requireIncomplete("No accessibility children read for AXGroup") {
                let _: [Node] = try Control.captureChildren(optionalLabel, role: "AXGroup")
            }
        }
        for error: AXError in [.cannotComplete, .invalidUIElement, .notImplemented] {
            try requireIncomplete(kAXValueAttribute) {
                _ = try capturedAttribute(error, value: nil, name: kAXValueAttribute)
            }
        }
        try requireIncomplete("Missing value") {
            _ = try capturedAttribute(.success, value: nil, name: kAXValueAttribute)
        }
        try requireIncomplete("Unexpected accessibility children") {
            let _: [Node] = try Control.captureChildren("wrong type", role: "AXStaticText")
        }

        print("Preview AX capture checks passed: presence, absence, read failure, optional values, and traversal limits.")
    }
}

import AruviKit
import SwiftUI

/// A page's text, which can be selected to highlight it.
struct ReaderTextView {
    let markdown: String
    var links: [ItemLink] = []
    var highlights: [Highlight] = []
    var pictures: [String: PlatformImage] = [:]
    var onHighlight: ((_ quote: String, _ prefix: String, _ withNote: Bool) -> Void)?
    var onTap: ((String) -> Void)?
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.colorScheme) private var scheme

    struct Shown: Equatable {
        var markdown: String
        var links: [ItemLink]
        var highlights: [Highlight]
        var pictures: Set<String>
        var type: DynamicTypeSize
        var scheme: ColorScheme
    }

    private var now: Shown { Shown(markdown: markdown, links: links, highlights: highlights, pictures: Set(pictures.keys), type: type, scheme: scheme) }

    private func text(_ style: ReaderText.Style) -> NSAttributedString {
        ReaderText.render(markdown, links: links, pictures: pictures, highlights: highlights, style: style)
    }

    func makeCoordinator() -> Coordinator { Coordinator() }
}

#if os(macOS)
extension ReaderTextView: NSViewRepresentable {
    func makeNSView(context: Context) -> PageTextView {
        let view = PageTextView(usingTextLayoutManager: true)
        view.isEditable = false
        view.drawsBackground = false
        view.textContainerInset = .zero
        view.textContainer?.lineFragmentPadding = 0
        view.textContainer?.widthTracksTextView = true
        view.isVerticallyResizable = false
        view.linkTextAttributes = [.underlineStyle: NSUnderlineStyle.single.rawValue, .cursor: NSCursor.pointingHand]
        view.delegate = context.coordinator
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setAccessibilityIdentifier("text")
        return view
    }

    func updateNSView(_ view: PageTextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        coordinator.openURL = openURL
        view.onHighlight = onTap
        guard coordinator.shown != now else { return }
        coordinator.shown = now
        var style = ReaderText.Style()
        style.highlight = NSColor(named: "AccentSoft") ?? .systemYellow
        view.textStorage?.setAttributedString(text(style))
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView view: PageTextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0, let layout = view.textLayoutManager else { return nil }
        view.textContainer?.size = CGSize(width: width, height: .greatestFiniteMagnitude)
        layout.ensureLayout(for: layout.documentRange)
        return CGSize(width: width, height: layout.usageBoundsForTextContainer.height.rounded(.up))
    }

    final class PageTextView: NSTextView {
        var onHighlight: ((String) -> Void)?

        override func mouseDown(with event: NSEvent) {
            // It returns once the button is up, after any selecting.
            super.mouseDown(with: event)
            guard selectedRange().length == 0, let text = textStorage, text.length > 0 else { return }
            let index = min(characterIndexForInsertion(at: convert(event.locationInWindow, from: nil)), text.length - 1)
            if text.attribute(.link, at: index, effectiveRange: nil) == nil, let id = text.attribute(.aruviHighlight, at: index, effectiveRange: nil) as? String { onHighlight?(id) }
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ReaderTextView?
        var openURL: OpenURLAction?
        var shown: Shown?

        func textView(_ view: NSTextView, clickedOnLink link: Any, at index: Int) -> Bool {
            if let url = link as? URL { openURL?(url) }
            return true
        }

        func textView(_ view: NSTextView, menu: NSMenu, for event: NSEvent, at index: Int) -> NSMenu? {
            guard parent?.onHighlight != nil, ReaderText.quote(view.selectedRange(), in: view.attributedString()) != nil else { return menu }
            func item(_ title: String, _ icon: Icon, _ action: Selector) -> NSMenuItem {
                let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
                item.target = self
                item.representedObject = view
                item.image = NSImage(named: icon.name)
                return item
            }
            menu.insertItem(item(String(localized: "Highlight"), .highlighter, #selector(highlight)), at: 0)
            menu.insertItem(item(String(localized: "Add note"), .note, #selector(highlightWithNote)), at: 1)
            menu.insertItem(.separator(), at: 2)
            return menu
        }

        @objc private func highlight(_ item: NSMenuItem) { mark(item, withNote: false) }
        @objc private func highlightWithNote(_ item: NSMenuItem) { mark(item, withNote: true) }
        private func mark(_ item: NSMenuItem, withNote: Bool) {
            guard let view = item.representedObject as? NSTextView, let found = ReaderText.quote(view.selectedRange(), in: view.attributedString()) else { return }
            view.setSelectedRange(NSRange(location: view.selectedRange().location, length: 0))
            parent?.onHighlight?(found.quote, found.prefix, withNote)
        }
    }
}
#else
extension ReaderTextView: UIViewRepresentable {
    func makeUIView(context: Context) -> UITextView {
        let view = UITextView(usingTextLayoutManager: true)
        view.isEditable = false
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.adjustsFontForContentSizeCategory = false
        view.linkTextAttributes = [.underlineStyle: NSUnderlineStyle.single.rawValue]
        view.delegate = context.coordinator
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.accessibilityIdentifier = "text"
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        coordinator.openURL = openURL
        guard coordinator.shown != now else { return }
        coordinator.shown = now
        var style = ReaderText.Style()
        style.tint = UIColor(named: "AccentColor") ?? .tintColor
        style.highlight = UIColor(named: "AccentSoft") ?? .systemYellow
        style.traits = view.traitCollection.modifyingTraits { $0.preferredContentSizeCategory = UIContentSizeCategory(type) }
        view.attributedText = text(style)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        return CGSize(width: width, height: uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: ReaderTextView?
        var openURL: OpenURLAction?
        var shown: Shown?

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let highlight = parent?.onHighlight, let found = ReaderText.quote(range, in: textView.attributedText) else { return nil }
            func action(_ title: String, _ icon: Icon, withNote: Bool) -> UIAction {
                UIAction(title: title, image: PlatformImage(named: icon.name)) { [weak textView] _ in
                    textView?.selectedTextRange = nil
                    highlight(found.quote, found.prefix, withNote)
                }
            }
            return UIMenu(children: [
                action(String(localized: "Highlight"), .highlighter, withNote: false),
                action(String(localized: "Add note"), .note, withNote: true)
            ] + suggestedActions)
        }

        func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
            switch textItem.content {
            case .link(let url): UIAction { [weak self] _ in self?.openURL?(url) }
            case .tag(let id): UIAction { [weak self] _ in self?.parent?.onTap?(id) }
            default: defaultAction
            }
        }

        func textView(_ textView: UITextView, menuConfigurationFor textItem: UITextItem, defaultMenu: UIMenu) -> UITextItem.MenuConfiguration? {
            if case .link = textItem.content { .init(menu: defaultMenu) } else { nil }
        }
    }
}
#endif

import AruviKit
import SwiftUI
import UIKit

/// A page's text, which can be selected to highlight it.
struct ReaderTextView: UIViewRepresentable {
    let markdown: String
    var links: [ItemLink] = []
    var highlights: [Highlight] = []
    var pictures: [String: UIImage] = [:]
    var onHighlight: ((_ quote: String, _ prefix: String, _ withNote: Bool) -> Void)?
    var onTap: ((String) -> Void)?
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.colorScheme) private var scheme

    func makeCoordinator() -> Coordinator { Coordinator() }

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
        let shown = Shown(markdown: markdown, links: links, highlights: highlights, pictures: Set(pictures.keys), type: type, scheme: scheme)
        guard coordinator.shown != shown else { return }
        coordinator.shown = shown
        var style = ReaderText.Style()
        style.tint = UIColor(named: "AccentColor") ?? .tintColor
        style.highlight = UIColor(named: "AccentSoft") ?? .systemYellow
        style.traits = view.traitCollection.modifyingTraits { $0.preferredContentSizeCategory = UIContentSizeCategory(type) }
        view.attributedText = ReaderText.render(markdown, links: links, pictures: pictures, highlights: highlights, style: style)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        return CGSize(width: width, height: uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    }

    struct Shown: Equatable {
        var markdown: String
        var links: [ItemLink]
        var highlights: [Highlight]
        var pictures: Set<String>
        var type: DynamicTypeSize
        var scheme: ColorScheme
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: ReaderTextView?
        var openURL: OpenURLAction?
        var shown: Shown?

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let highlight = parent?.onHighlight, let found = ReaderText.quote(range, in: textView.attributedText) else { return nil }
            func action(_ title: String, _ icon: Icon, withNote: Bool) -> UIAction {
                UIAction(title: title, image: UIImage(named: icon.name)) { [weak textView] _ in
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

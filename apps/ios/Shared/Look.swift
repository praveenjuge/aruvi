import AruviKit
import SwiftUI

extension View {
    /// How every page of boxes looks. A grouped list leaves 35 points above its first box, which is a gap under a title.
    func boxes() -> some View {
        #if os(macOS)
        formStyle(.grouped)
        #else
        formStyle(.grouped).listStyle(.insetGrouped).contentMargins(.top, 8, for: .scrollContent)
        #endif
    }
}

extension View {
    func count(_ count: Int) -> some View { modifier(Count(count: count)) }
}

/// How many things a row leads to. The largest text needs the whole width for the name, so there it goes below.
private struct Count: ViewModifier {
    let count: Int
    @Environment(\.dynamicTypeSize) private var type

    func body(content: Content) -> some View {
        if type.isAccessibilitySize {
            VStack(alignment: .leading) {
                content
                if count > 0 { Text(count, format: .number).foregroundStyle(.secondary) }
            }
        } else {
            content.badge(count)
        }
    }
}

extension Tone {
    var color: Color { Color(rawValue) }
}

extension Folder {
    var icon: Icon { isSmart ? .folderSearch : .folder }
    var color: Color { Tone.ofFolder(id).color }
}

extension ItemType {
    var icon: Icon {
        switch self {
        case .link: .link
        case .note, .other: .note
        case .image: .image
        case .pdf: .pdf
        }
    }
    var color: Color {
        switch self {
        case .link: Tone.blue.color
        case .note, .other: Tone.amber.color
        case .image: Tone.violet.color
        case .pdf: Tone.rose.color
        }
    }
    var label: LocalizedStringResource {
        switch self {
        case .link: "Link"
        case .note, .other: "Note"
        case .image: "Image"
        case .pdf: "PDF"
        }
    }
    var plural: LocalizedStringKey {
        switch self {
        case .link: "Links"
        case .note, .other: "Notes"
        case .image: "Images"
        case .pdf: "PDFs"
        }
    }
}

extension Item {
    var shownTitle: String { displayTitle ?? String(localized: "Untitled") }
}

struct FolderLabel: View {
    let folder: Folder
    var body: some View {
        Label { Text(verbatim: folder.name) } icon: { IconImage(folder.icon).foregroundStyle(folder.color) }
    }
}

extension APIError {
    /// Why it didn't work, in the server's words when it has some for people.
    var text: String {
        switch self {
        case .offline: String(localized: "Can't reach your Aruvi. Check your connection and try again.")
        case .signedOut: String(localized: "Sign in to continue.")
        case .notAruvi: String(localized: "No Aruvi answers at this address.")
        case .busy: String(localized: "Your Aruvi is busy. Try again in a minute.")
        case .refused(_, let message, let code):
            switch code {
            case "INVALID_EMAIL_OR_PASSWORD": String(localized: "Wrong email or password")
            case "INVALID_EMAIL": String(localized: "That doesn't look like an email address")
            case "INVALID_PASSWORD": String(localized: "That isn't your current password")
            case "REGISTRATION_CLOSED": String(localized: "Nobody can create an account here right now. Ask the person who runs this Aruvi.")
            case "EMAIL_NOT_SET_UP": String(localized: "Email isn't set up yet.")
            default: message.isEmpty ? String(localized: "Something went wrong. Please try again.") : message
            }
        }
    }
}

import AruviKit
import SwiftUI
import UniformTypeIdentifiers

/// An item or a folder on its way to another folder, by drag and drop.
struct Carried: Codable, Transferable {
    enum Kind: String, Codable { case item, folder }
    var kind: Kind
    var id: String

    static var transferRepresentation: some TransferRepresentation { CodableRepresentation(contentType: UTType(exportedAs: "com.praveenjuge.aruvi.carried")) }
}

extension Store {
    /// Whether anything of it could go there.
    @discardableResult
    func drop(_ things: [Carried], into folder: Folder) -> Bool {
        var moved = false
        for thing in things {
            switch thing.kind {
            case .item where !folder.isSmart && items[thing.id]?.folderId != folder.id:
                move(thing.id, to: folder.id)
                moved = true
            case .folder where !folder.isSmart && !folders.inside(thing.id).contains(folder.id):
                guard let one = folders.first(where: { $0.id == thing.id }), one.id != folder.id, one.parentId != folder.id else { continue }
                make(.moveFolder(id: one.id, parent: folder.id), saying: String(localized: "Moved \(one.name)"))
                moved = true
            default: break
            }
        }
        return moved
    }
}

extension View {
    /// An iPhone has nowhere to drop an item, and its long press is for the menu.
    @ViewBuilder func carried(_ id: String, if isWide: Bool) -> some View {
        if isWide { draggable(Carried(kind: .item, id: id)) } else { self }
    }
}

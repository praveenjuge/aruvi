@testable import AruviKit
import Foundation
import Testing

struct DecodingTests {
    private func read<T: Decodable>(_ json: String) throws -> T { try JSONDecoder().decode(T.self, from: Data(json.utf8)) }

    @Test func `values and fields from a newer server don't stop a page of items`() throws {
        let page: ItemPage = try read("""
        {"items":[
          {"id":"a","type":"hologram","state":"frozen","title":"Odd","tags":[{"name":"x","addedBy":"robot"},{"nope":1}],"savedAt":1.5,"file":{"odd":true},"brandNew":{"deep":[1]}},
          {"title":"no id"},
          {"id":"b","type":"link","url":"https://www.example.com/x","title":"","wordCount":460,"tags":null}
        ],"total":3,"nextOffset":null,"extra":true}
        """)
        #expect(page.items.map(\.id) == ["a", "b"])
        #expect(page.items[0].type == .other)
        #expect(page.items[0].state == .active)
        #expect(page.items[0].tags.map(\.name) == ["x"])
        #expect(page.items[1].minutes == 2)
        #expect(page.items[1].site == "example.com")
    }

    @Test func `an item with its text survives being kept on the device`() throws {
        let detail: ItemDetail = try read(#"{"id":"a","type":"link","title":"T","content":"Text","folderPath":"A/B","highlights":[{"id":"h","quote":"Te","prefix":""}],"links":[{"label":"X","item":{"id":"z"}},{"label":"Y","item":null}]}"#)
        let again = try JSONDecoder().decode(ItemDetail.self, from: JSONEncoder().encode(detail))
        #expect(again == detail)
        #expect(again.content == "Text" && again.highlights.count == 1 && again.links.count == 2)
    }

    @Test func `only an Aruvi's answer reads as a session`() throws {
        let session: SessionInfo = try read(#"{"user":null,"registration":"open","email":"missing","addresses":null,"linkFor":null}"#)
        #expect(session.canRegister && !session.emailWorks && session.user == nil)
        #expect(throws: (any Error).self) { let _: SessionInfo = try read(#"{"status":"ok"}"#) }
    }

    @Test func `the sign-in cookie is kept without what goes with it, secure or not`() throws {
        let origin = URL(string: "https://aruvi.example.com")!
        for name in ["aruvi.session_token", "__Secure-aruvi.session_token"] {
            let response = HTTPURLResponse(url: origin, statusCode: 200, httpVersion: nil, headerFields: ["Set-Cookie": "\(name)=abc.d%2Be%3D; Max-Age=1209600; Path=/; HttpOnly; Secure; SameSite=Lax"])!
            #expect(Client.sessionCookie(in: response, from: origin) == "\(name)=abc.d%2Be%3D")
        }
    }

    @Test func `each request says where it's from, and leaving out isn't null`() throws {
        let client = Client(origin: URL(string: "https://aruvi.example.com")!, cookie: "a=b")
        let request = client.request("GET", "/api/v1/items", query: ["q": "c++ & tag:x", "folder": nil])
        #expect(request.value(forHTTPHeaderField: "Origin") == "https://aruvi.example.com")
        #expect(request.value(forHTTPHeaderField: "User-Agent")?.wholeMatch(of: /Aruvi\/[\d.]+ \((iPhone; iOS|iPad; iPadOS|Mac; macOS) [\d.]+\)/) != nil)
        #expect(request.url?.query() == "q=c%2B%2B%20%26%20tag:x")
        let body = String(decoding: try JSONEncoder().encode(JSON.object(Patch(folder: Patch.Folder.none, remind: .at(1_798_650_135_627)).body)), as: UTF8.self)
        #expect(body.contains(#""folderId":null"#) && body.contains(#""remindAt":1798650135627"#) && !body.contains("title"))
    }

    @Test func `knows when a server takes ids made here`() throws {
        let without: JSON = ["paths": ["/api/v1/items/notes": ["post": ["requestBody": ["content": ["application/json": ["schema": ["properties": ["note": [:]]]]]]]]]]
        let with: JSON = ["paths": ["/api/v1/items/notes": ["post": ["requestBody": ["content": ["application/json": ["schema": ["$ref": "#/components/schemas/SaveNote"]]]]]]],
                          "components": ["schemas": ["SaveNote": ["properties": ["id": [:]]]]]]
        #expect(!Client.takesIds(without) && Client.takesIds(with))
    }

    /// The same ids as `folderTone` in `apps/web/src/components/Folders.ts` gives.
    @Test(arguments: [("a", Tone.violet), ("work", Tone.violet), ("01a2c7e7-044b-77ee-966a-96923d7f7a88", Tone.amber)])
    func `a folder has the colour it has on the web`(id: String, tone: Tone) { #expect(Tone.ofFolder(id) == tone) }

    @Test func `a folder in a circle, or without its parent, still shows once`() {
        let folders = [Folder(id: "a", name: "A"), Folder(id: "b", name: "B", parentId: "a"), Folder(id: "c", name: "C", parentId: "gone")]
        #expect(folders.tree().map(\.depth) == [0, 1, 0])
        #expect(folders.path(of: "b") == "A / B")
        #expect(folders.inside("a") == ["a", "b"])
    }

    @Test func namesAnItemWithTheBestThereIs() {
        #expect(Item(id: "1", type: .note, title: "Title", note: "Words").displayTitle == "Title")
        let note = Item(id: "2", type: .note, note: "\n## First *line*\nand more")
        #expect(note.displayTitle == "First line")
        #expect(note.blurb == "and more", "Its name isn't repeated")
        #expect(Item(id: "3", type: .link, url: "https://example.com/a").displayTitle == "https://example.com/a")
        #expect(Item(id: "4", type: .note).displayTitle == nil)
    }

    @Test func `the storage bar adds up to the total`() throws {
        let json = #"{"items":{"count":24,"bytes":1629},"files":{"count":2,"bytes":5000},"snapshots":{"count":6,"bytes":6106789},"text":{"count":6,"bytes":179553},"searchIndex":70,"trash":{"count":14,"bytes":792},"total":6293041,"room":{"used":6111789,"limit":null}}"#
        let usage = try JSONDecoder().decode(StorageUsage.self, from: Data(json.utf8))
        #expect(usage.parts.map(\.bytes).reduce(0, +) == usage.total)
        #expect(usage.room.limit == nil)
        #expect(try JSONDecoder().decode(StorageUsage.self, from: JSONEncoder().encode(usage)) == usage, "It's kept for offline")
    }
}

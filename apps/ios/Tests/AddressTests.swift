@testable import AruviKit
import Foundation
import Testing

struct AddressTests {
    @Test(arguments: [
        ("aruvi.example.com", "https://aruvi.example.com"),
        ("  Aruvi.Example.com/library?x=1 ", "https://aruvi.example.com"),
        ("https://aruvi.example.com:8443/", "https://aruvi.example.com:8443"),
        ("https://aruvi.example.com:443", "https://aruvi.example.com"),
        ("http://aruvi.example.com", "https://aruvi.example.com"),
        ("http://aruvi.example.com:80", "https://aruvi.example.com")
    ])
    func `an address becomes an https origin`(typed: String, origin: String) {
        #expect(Address.origin(of: typed)?.absoluteString == origin)
    }

    @Test(arguments: ["", "aruvi", "two words.com", "ftp://aruvi.example.com", "javascript:alert(1)", "https://user:pass@aruvi.example.com", ".com", "https://"])
    func `anything else isn't an address`(typed: String) {
        #expect(Address.origin(of: typed) == nil)
    }

    @Test func `only debug builds reach an Aruvi on this machine, over plain http`() {
        #expect(Address.origin(of: "localhost:4100", allowsLocal: true)?.absoluteString == "http://localhost:4100")
        #expect(Address.origin(of: "http://127.0.0.1:4100/x", allowsLocal: true)?.absoluteString == "http://127.0.0.1:4100")
        #expect(Address.origin(of: "localhost:4100", allowsLocal: false) == nil)
        #expect(Address.origin(of: "http://localhost.example.com", allowsLocal: true)?.scheme == "https")
    }

    @Test func `finds the link in shared text`() {
        #expect(Address.link(in: "Look: https://example.com/a?b=1).") == "https://example.com/a?b=1")
        #expect(Address.link(in: "example.com/page") == "example.com/page")
        #expect(Address.link(in: "just a thought") == nil)
    }

    @Test func `an id is a UUIDv7 that sorts by time`() throws {
        let early = newId(at: Date(timeIntervalSince1970: 1_700_000_000)), late = newId(at: Date(timeIntervalSince1970: 1_700_000_001))
        #expect(early < late)
        #expect(early.wholeMatch(of: /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/) != nil)
        #expect(early.hasPrefix("018bcfe5-6800"))
    }
}
